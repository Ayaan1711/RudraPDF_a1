import { createWorker } from 'tesseract.js';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { renderPageToBlob } from './pdf';

export interface OcrPage {
  page: number;
  text: string;
}

export interface OcrResult {
  pages: OcrPage[];
  text: string;
  createdAt: number;
}

const asset = (path: string) =>
  new URL(`${import.meta.env.BASE_URL}${path}`, window.location.href).href;

const tidy = (raw: string) =>
  raw
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const transcript = (pages: OcrPage[]) =>
  pages.map((page) => `--- Page ${page.page + 1} ---\n${page.text}`).join('\n\n');

/**
 * Recognise text on the given pages (zero-based) locally. The worker, WASM core
 * and English traineddata are bundled under public/ocr, so pages never leave the
 * machine. Only the requested pages are rendered and read, which keeps a single
 * scan or a short range quick on a long document.
 */
export async function ocrPdf(
  doc: PDFDocumentProxy,
  pageIndices: number[],
  onProgress?: (message: string) => void,
): Promise<OcrResult> {
  const targets = [...new Set(pageIndices)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < doc.numPages)
    .sort((a, b) => a - b);
  if (!targets.length) throw new Error('Choose at least one page to read.');

  const total = targets.length;
  let currentPage = targets[0] + 1;
  onProgress?.('Loading OCR engine…');
  const worker = await createWorker('eng', 1, {
    workerPath: asset('ocr/worker.min.js'),
    corePath: asset('ocr/'),
    langPath: asset('ocr'),
    logger: (message) => {
      if (message.status === 'recognizing text') {
        onProgress?.(
          `Reading page ${currentPage} · ${Math.round((message.progress || 0) * 100)}%`,
        );
      } else if (
        message.status.includes('loading') ||
        message.status.includes('initializing')
      ) {
        onProgress?.('Starting OCR engine…');
      }
    },
  });

  try {
    const pages: OcrPage[] = [];
    for (const [position, pageIndex] of targets.entries()) {
      currentPage = pageIndex + 1;
      onProgress?.(
        `Rendering page ${currentPage}${total > 1 ? ` (${position + 1} of ${total})` : ''}…`,
      );
      const raster = await renderPageToBlob(doc, pageIndex, 2);
      const buffer = raster.png.buffer.slice(
        raster.png.byteOffset,
        raster.png.byteOffset + raster.png.byteLength,
      ) as ArrayBuffer;
      const { data } = await worker.recognize(new Blob([buffer], { type: 'image/png' }));
      pages.push({ page: pageIndex, text: tidy(String(data.text ?? '')) });
    }
    return { pages, text: transcript(pages), createdAt: Date.now() };
  } finally {
    await worker.terminate();
  }
}

/**
 * Fold a pass over some pages into text already recognised, so reading one page
 * later never throws away an earlier run over the rest of the document.
 */
export function mergeOcr(previous: OcrResult | null, next: OcrResult): OcrResult {
  if (!previous) return next;
  const byPage = new Map<number, string>();
  for (const page of previous.pages) byPage.set(page.page, page.text);
  for (const page of next.pages) byPage.set(page.page, page.text);
  const pages = [...byPage.entries()]
    .sort(([a], [b]) => a - b)
    .map(([page, text]) => ({ page, text }));
  return { pages, text: transcript(pages), createdAt: next.createdAt };
}

/**
 * OCR text as a page-indexed array, the shape search, export and the assistant
 * expect. Pages outside the recognised range are empty, never shifted.
 */
export function ocrTextByPage(result: OcrResult | null): string[] | undefined {
  if (!result || !result.pages.length) return undefined;
  const last = Math.max(...result.pages.map((page) => page.page));
  const byPage: string[] = Array.from({ length: last + 1 }, () => '');
  for (const page of result.pages) byPage[page.page] = page.text;
  return byPage;
}
