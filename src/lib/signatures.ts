/**
 * Drawn signatures are kept on this device so they can be reused without
 * redrawing. Everything stays local: no upload, no account.
 */
const DB_NAME = 'rudrapdf-signatures';
const DB_VERSION = 1;
const STORE = 'signatures';

export interface SavedSignature {
  id: string;
  dataUrl: string;
  aspect: number;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser has no local storage for signatures.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the signature store.'));
  });
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null;
  });
  dbPromise = opening;
  return opening;
}

function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return database().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let result: T | undefined;
        const tx = db.transaction(STORE, mode);
        const request = action(tx.objectStore(STORE));
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => reject(request.error ?? new Error('The signature request failed.'));
        tx.oncomplete = () => resolve(result as T);
        tx.onabort = () => reject(tx.error ?? new Error('The signature store closed early.'));
      }),
  );
}

export async function listSignatures(): Promise<SavedSignature[]> {
  try {
    const all = await run<SavedSignature[]>('readonly', (store) => store.getAll());
    return (all ?? []).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveSignature(dataUrl: string, aspect: number): Promise<SavedSignature> {
  const record: SavedSignature = {
    id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    dataUrl,
    aspect,
    createdAt: Date.now(),
  };
  await run('readwrite', (store) => store.put(record));
  return record;
}

export async function deleteSignature(id: string): Promise<void> {
  try {
    await run('readwrite', (store) => store.delete(id));
  } catch {
    /* Nothing to delete. */
  }
}
