import { PDFDocument } from 'pdf-lib';
import { openPdf, renderPageToBlob } from './pdf';

export interface CompressOptions {
  mode: 'lossless' | 'strong';
  quality: number; // 0.3 - 0.95
  dpi: number; // 96 - 220
  grayscale: boolean;
}

export interface CompressResult {
  bytes: Uint8Array;
  pages: number;
}

export async function compressPdf(
  bytes: Uint8Array,
  options: CompressOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<CompressResult> {
  if (options.mode === 'lossless') {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const out = await doc.save({ useObjectStreams: true, addDefaultPage: false });
    return { bytes: out, pages: doc.getPageCount() };
  }

  const js = await openPdf(bytes);
  const out = await PDFDocument.create();
  try {
    for (let i = 0; i < js.numPages; i++) {
      const page = await js.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(options.dpi, 220) / 72;
      const raster = await renderPageToBlob(js, i, scale);
      // Re-encode as JPEG for actual size reduction.
      const img = document.createElement('canvas');
      img.width = Math.max(1, Math.round(raster.width));
      img.height = Math.max(1, Math.round(raster.height));
      const ctx = img.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');
      if (options.grayscale) ctx.filter = 'grayscale(1)';
      const pngBuffer = raster.png.buffer.slice(
        raster.png.byteOffset,
        raster.png.byteOffset + raster.png.byteLength,
      ) as ArrayBuffer;
      const bitmap = await createImageBitmap(new Blob([pngBuffer], { type: 'image/png' }));
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      const dataUrl = img.toDataURL('image/jpeg', Math.min(0.95, Math.max(0.3, options.quality)));
      const base64 = dataUrl.split(',')[1] ?? '';
      const binary = atob(base64);
      const jpg = new Uint8Array(binary.length);
      for (let j = 0; j < binary.length; j++) jpg[j] = binary.charCodeAt(j);
      const embedded = await out.embedJpg(jpg);
      const newPage = out.addPage([base.width, base.height]);
      newPage.setRotation(newPage.getRotation());
      newPage.drawImage(embedded, { x: 0, y: 0, width: base.width, height: base.height });
      onProgress?.(i + 1, js.numPages);
    }
    const rasterised = await out.save();
    // Rasterising destroys the text/vector layer, so only use it when it gives a
    // meaningful reduction. Compare against the best non-rasterised output and
    // require at least a 10% saving before replacing it.
    try {
      const lossless = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const compact = await lossless.save({ useObjectStreams: true, addDefaultPage: false });
      const bestNonRaster = compact.length < bytes.length ? compact : bytes;
      if (rasterised.length < Math.floor(bestNonRaster.length * 0.9)) {
        return { bytes: rasterised, pages: js.numPages };
      }
      if (compact.length < bytes.length) {
        return { bytes: compact, pages: js.numPages };
      }
    } catch {
      // If the lossless re-pack fails, still avoid a trivial or bloated raster.
      if (rasterised.length < Math.floor(bytes.length * 0.9)) {
        return { bytes: rasterised, pages: js.numPages };
      }
    }
    return { bytes: bytes.slice(), pages: js.numPages };
  } finally {
    js.destroy();
  }
}
