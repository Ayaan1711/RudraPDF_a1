/**
 * PDF security helpers.
 *
 * pdf-lib (the version used for drawing) cannot decrypt or encrypt, so the
 * maintained fork @cantoo/pdf-lib is loaded lazily only when a document needs
 * password handling. That keeps the editor bundle small.
 */

type Cantoo = typeof import('@cantoo/pdf-lib');

let cantooPromise: Promise<Cantoo> | null = null;
const loadCantoo = (): Promise<Cantoo> => {
  if (!cantooPromise) cantooPromise = import('@cantoo/pdf-lib');
  return cantooPromise;
};

export async function isEncrypted(bytes: Uint8Array): Promise<boolean> {
  try {
    const { PDFDocument } = await loadCantoo();
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return (doc as unknown as { isEncrypted?: boolean }).isEncrypted === true;
  } catch {
    return false;
  }
}

/**
 * Decrypt with a known password and return a plain, unrestricted copy.
 *
 * Loading with the password decrypts the content, but the fork's writer keeps
 * re-encrypting streams. Copying the decrypted pages into a brand-new document
 * guarantees the output has no `/Encrypt` dictionary at all.
 */
export async function decryptPdf(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const { PDFDocument } = await loadCantoo();
  try {
    const source = await PDFDocument.load(bytes, { password, updateMetadata: false });
    const out = await PDFDocument.create();
    const pages = await out.copyPages(source, source.getPageIndices());
    pages.forEach((page) => out.addPage(page));
    try {
      if (source.getTitle()) out.setTitle(source.getTitle()!);
      if (source.getAuthor()) out.setAuthor(source.getAuthor()!);
      if (source.getSubject()) out.setSubject(source.getSubject()!);
      const keywords = source.getKeywords();
      if (keywords) {
        out.setKeywords(
          keywords
            .split(',')
            .map((keyword) => keyword.trim())
            .filter(Boolean),
        );
      }
      out.setCreator(source.getCreator() || 'RudraPDF');
      out.setProducer('RudraPDF (unlocked copy)');
    } catch {
      /* metadata is best-effort */
    }
    return await out.save();
  } catch {
    throw new Error('That password did not unlock this document.');
  }
}

export interface ProtectOptions {
  userPassword: string;
  ownerPassword?: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  allowModifying: boolean;
  allowAnnotating: boolean;
}

/** Encrypt with AES-256. An empty owner password reuses the user password. */
export async function protectPdf(bytes: Uint8Array, options: ProtectOptions): Promise<Uint8Array> {
  if (!options.userPassword) throw new Error('Choose a password first.');
  const { PDFDocument } = await loadCantoo();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  doc.encrypt({
    userPassword: options.userPassword,
    ownerPassword: options.ownerPassword || options.userPassword,
    algorithm: 'AES-256',
    permissions: {
      // The writer treats any truthy `printing` value as allowed, so the
      // denied case has to be `false` - the string 'none' would grant printing.
      printing: options.allowPrinting ? 'highResolution' : false,
      copying: options.allowCopying,
      modifying: options.allowModifying,
      annotating: options.allowAnnotating,
    },
  });
  return doc.save();
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const view = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', view);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function passwordStrength(password: string): { score: number; label: string } {
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong', 'Excellent'];
  return { score, label: labels[Math.min(score, labels.length - 1)] };
}
