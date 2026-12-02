export interface DesktopOpenResult {
  name: string;
  bytes: ArrayBuffer;
}

export interface RudraDesktopApi {
  isDesktop: true;
  openPdf: () => Promise<DesktopOpenResult | null>;
  openPdfPath: (filePath: string) => Promise<DesktopOpenResult | null>;
  savePdf: (bytes: ArrayBuffer, suggestedName: string) => Promise<boolean>;
  onMenu: (cb: (action: 'open' | 'save' | 'export' | 'help' | 'new') => void) => () => void;
  onFileOpen: (cb: (result: DesktopOpenResult) => void) => () => void;
}

declare global {
  interface Window {
    rudra?: RudraDesktopApi;
  }
}

export const isDesktop = (): boolean => typeof window !== 'undefined' && !!window.rudra;

export async function choosePdfFile(): Promise<{ name: string; bytes: Uint8Array } | null> {
  if (window.rudra) {
    const result = await window.rudra.openPdf();
    if (!result) return null;
    return { name: result.name, bytes: new Uint8Array(result.bytes) };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      resolve({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    };
    input.click();
  });
}

export async function savePdfBytes(bytes: Uint8Array, name: string): Promise<void> {
  if (window.rudra) {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const saved = await window.rudra.savePdf(buffer, name);
    if (!saved) throw new Error('Save cancelled.');
    return;
  }
  const blob = new Blob([bytes.slice()], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image.'));
    reader.readAsDataURL(file);
  });
}

/** Convert any browser-supported image into a PNG data URL (for pdf-lib). */
export async function normalizeImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  const raw = await readFileAsDataUrl(file);
  if (/^data:image\/(png|jpeg)/.test(raw)) {
    const size = await imageSize(raw);
    return { dataUrl: raw, width: size.width, height: size.height };
  }
  const img = await loadImage(raw);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.drawImage(img, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = src;
  });
}

export async function imageSize(src: string): Promise<{ width: number; height: number }> {
  const img = await loadImage(src);
  return { width: img.naturalWidth, height: img.naturalHeight };
}

export function downloadFileName(name: string, suffix = ''): string {
  const base = name.replace(/\.pdf$/i, '');
  return `${base}${suffix}.pdf`;
}
