import type { Annot, DocMetadata, FormValues } from './types';

/**
 * Autosave keeps the working document - the PDF bytes as currently edited plus
 * every mark-up, the metadata and the form values - in IndexedDB on this
 * machine only. It is a crash/reload safety net, not a file save: a real copy
 * is still written with Export.
 *
 * The bytes and the working state live in separate records. A mark-up, a
 * metadata tweak or a form value only touches the small state record; the PDF
 * itself is written again only when the document's bytes are actually replaced
 * (a page operation, a merge, a new file).
 *
 * IndexedDB is used rather than localStorage because documents are binary and
 * routinely larger than the ~5 MB a string store allows.
 */
const DB_NAME = 'rudrapdf-session';
const DB_VERSION = 2;
/** One small record: which document is open, with its mark-ups and settings. */
const STATE_STORE = 'state';
const STATE_KEY = 'current';
/** One record per document, keyed by a generated id. */
const BYTES_STORE = 'documents';
const SESSION_VERSION = 2;
/** Version 1 kept both halves in one record under this store. */
const LEGACY_STORE = 'working';

/** Beyond this a document is left to the user to save, rather than filling the quota. */
export const MAX_SESSION_BYTES = 96 * 1024 * 1024;

export interface SessionSnapshot {
  name: string;
  bytes: Uint8Array;
  annotations: Annot[];
  meta: DocMetadata;
  formValues: FormValues;
}

export interface SavedSession extends SessionSnapshot {
  savedAt: number;
}

interface StoredState {
  version: number;
  bytesKey: string;
  name: string;
  annotations: Annot[];
  meta: DocMetadata;
  formValues: FormValues;
  savedAt: number;
}

interface StoredBytes {
  bytes: Uint8Array;
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser has no local storage for autosaves.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) db.createObjectStore(STATE_STORE);
      if (!db.objectStoreNames.contains(BYTES_STORE)) db.createObjectStore(BYTES_STORE);
      // The combined record cannot be split cheaply, and nobody can restore it
      // with this build, so it is dropped rather than left as dead weight.
      if (db.objectStoreNames.contains(LEGACY_STORE)) db.deleteObjectStore(LEGACY_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the autosave store.'));
    request.onblocked = () => reject(new Error('The autosave store is busy in another tab.'));
  });
  // A failed open is not cached, so a later edit can retry once the browser
  // has recovered (for example after the user grants storage permission).
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null;
  });
  dbPromise = opening;
  return opening;
}

function run<T>(
  storeName: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return database().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let result: T | undefined;
        const tx = db.transaction(storeName, mode);
        const request = action(tx.objectStore(storeName));
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => reject(request.error ?? new Error('The autosave request failed.'));
        tx.oncomplete = () => resolve(result as T);
        tx.onabort = () => reject(tx.error ?? new Error('The autosave store closed early.'));
      }),
  );
}

/** Last bytes written by this tab, so an unchanged document is never rewritten. */
let cachedBytes: Uint8Array | null = null;
let cachedKey: string | null = null;

/**
 * Writes run one at a time: a mark-up saved while a page operation is landing
 * must not leave the state record pointing at bytes that were pruned after it.
 */
let queue: Promise<void> = Promise.resolve();

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

async function ensureBytes(bytes: Uint8Array): Promise<{ key: string; written: boolean }> {
  const key = cachedKey;
  if (cachedBytes === bytes && key) {
    // Another tab may have pruned this record after its own save.
    const present = await run<number>(BYTES_STORE, 'readonly', (store) => store.count(key));
    if (present > 0) return { key, written: false };
  }
  const fresh = newKey();
  const record: StoredBytes = { bytes, savedAt: Date.now() };
  await run(BYTES_STORE, 'readwrite', (store) => store.put(record, fresh));
  cachedBytes = bytes;
  cachedKey = fresh;
  return { key: fresh, written: true };
}

/** Drop document blobs no longer referenced; at most one is kept. */
async function pruneDocuments(keep: string): Promise<void> {
  try {
    const keys = await run<IDBValidKey[]>(BYTES_STORE, 'readonly', (store) => store.getAllKeys());
    const stale = keys.filter((key) => key !== keep);
    if (!stale.length) return;
    await run(BYTES_STORE, 'readwrite', (store) => {
      for (const key of stale) store.delete(key);
      return store.count();
    });
  } catch {
    /* An orphaned blob is harmless; the next save tries again. */
  }
}

function isStoredState(value: unknown): value is StoredState {
  const state = value as Partial<StoredState> | null | undefined;
  return (
    !!state &&
    state.version === SESSION_VERSION &&
    typeof state.bytesKey === 'string' &&
    typeof state.name === 'string' &&
    Array.isArray(state.annotations) &&
    typeof state.meta === 'object' &&
    state.meta !== null &&
    typeof state.formValues === 'object' &&
    state.formValues !== null
  );
}

function bytesOf(value: unknown): Uint8Array | null {
  const stored = value as Partial<StoredBytes> | null | undefined;
  return stored?.bytes instanceof Uint8Array && stored.bytes.byteLength > 0
    ? stored.bytes
    : null;
}

/**
 * Save the current working state. The PDF is only written when its bytes are a
 * different buffer from the one last saved, so editing mark-ups stays cheap.
 */
export function writeSession(snapshot: SessionSnapshot): Promise<void> {
  if (snapshot.bytes.byteLength > MAX_SESSION_BYTES) {
    return Promise.reject(new Error('The document is too large to autosave.'));
  }
  const write = async () => {
    const { key, written } = await ensureBytes(snapshot.bytes);
    const state: StoredState = {
      version: SESSION_VERSION,
      bytesKey: key,
      name: snapshot.name,
      annotations: snapshot.annotations,
      meta: snapshot.meta,
      formValues: snapshot.formValues,
      savedAt: Date.now(),
    };
    await run(STATE_STORE, 'readwrite', (store) => store.put(state, STATE_KEY));
    // Only after the record points at the new bytes may the old ones go.
    if (written) await pruneDocuments(key);
  };
  queue = queue.then(write, write);
  return queue;
}

/**
 * The document left behind by the last session, or null when there is none,
 * it cannot be read, or it is from an older layout this build cannot restore.
 */
export async function readSession(): Promise<SavedSession | null> {
  try {
    const state = await run<unknown>(STATE_STORE, 'readonly', (store) => store.get(STATE_KEY));
    if (!isStoredState(state)) return null;
    const stored = await run<unknown>(BYTES_STORE, 'readonly', (store) =>
      store.get(state.bytesKey),
    );
    const bytes = bytesOf(stored);
    if (!bytes) {
      await clearSession();
      return null;
    }
    // These are the buffers the editor is about to hold, so the next autosave
    // recognises them and leaves the document record alone.
    cachedBytes = bytes;
    cachedKey = state.bytesKey;
    return {
      name: state.name,
      bytes,
      annotations: state.annotations,
      meta: state.meta,
      formValues: state.formValues,
      savedAt: state.savedAt,
    };
  } catch {
    return null;
  }
}

export function clearSession(): Promise<void> {
  const clear = async () => {
    cachedBytes = null;
    cachedKey = null;
    try {
      await run(STATE_STORE, 'readwrite', (store) => store.delete(STATE_KEY));
    } catch {
      /* Nothing stored, or storage is unavailable. */
    }
    try {
      await run(BYTES_STORE, 'readwrite', (store) => store.clear());
    } catch {
      /* Nothing stored, or storage is unavailable. */
    }
  };
  queue = queue.then(clear, clear);
  return queue;
}
