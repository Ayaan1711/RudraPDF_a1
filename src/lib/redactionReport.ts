import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { openPdf, renderPageToBlob } from './pdf';

/**
 * Post-export proof that a redaction really removed something.
 *
 * Rasterising a page and losing its text layer is necessary but not obviously
 * sufficient: the box could be drawn in the wrong place, or a structure could
 * survive the cleanup. This walks the exported file again and checks three
 * things:
 *
 *  1. the redacted pages no longer carry a selectable text layer,
 *  2. the image pixels under every redaction box are black,
 *  3. no bookmark, XMP, attachment, layer, tag tree or annotation survived.
 *
 * All of it runs locally, on the bytes that are about to be saved.
 */

export interface RedactionBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RedactionVerification {
  /** True only when every check passed. */
  ok: boolean;
  checkedPages: number;
  boxesChecked: number;
  /** Pages that still expose selectable text after the redaction. */
  selectableTextPages: number[];
  /** No metadata, bookmark, attachment, layer, tag tree or annotation remains. */
  structuralClean: boolean;
  problems: string[];
  /** Set when the pixel check could not run (no canvas in this environment). */
  pixelCheck: 'passed' | 'failed' | 'unavailable';
  checkedAt: number;
}

/** Anything a PDF can use to repeat text outside the page image. */
const DOCUMENT_TRACES = [
  'Outlines',
  'Names',
  'Dests',
  'OCProperties',
  'Metadata',
  'StructTreeRoot',
  'MarkInfo',
  'PageLabels',
  'AcroForm',
  'OpenAction',
  'AA',
  'PieceInfo',
  'Collection',
  'Threads',
  'AF',
  'Perms',
];

const PAGE_TRACES = [
  'Annots',
  'Metadata',
  'PieceInfo',
  'B',
  'AA',
  'StructParents',
  'Tabs',
  'OC',
  'Dur',
  'Trans',
];

/** How much of a box may be non-black before the box counts as failed. */
const PIXEL_FAILURE_RATIO = 0.005;

/**
 * Check the exported bytes. Never throws: a check that cannot run is reported
 * as such, because a redaction export must not fail just because it could not
 * prove itself.
 */
export async function verifyRedaction(
  boxes: RedactionBox[],
  bytes?: Uint8Array,
  scale = 1,
): Promise<RedactionVerification> {
  const problems: string[] = [];
  const pages = [...new Set(boxes.map((box) => box.page))].sort((a, b) => a - b);
  let pixelCheck: RedactionVerification['pixelCheck'] = 'passed';
  let boxesChecked = 0;

  const structuralClean = await checkStructure(bytes ?? new Uint8Array(0), problems);
  const selectableTextPages: number[] = [];

  let doc;
  try {
    doc = await openPdf(bytes ?? new Uint8Array(0));
  } catch {
    return {
      ok: false,
      checkedPages: 0,
      boxesChecked: 0,
      selectableTextPages: [],
      structuralClean,
      problems: [...problems, 'The exported file could not be opened again for verification.'],
      pixelCheck: 'unavailable',
      checkedAt: Date.now(),
    };
  }

  try {
    for (const pageIndex of pages) {
      if (pageIndex < 0 || pageIndex >= doc.numPages) continue;
      let page;
      try {
        page = await doc.getPage(pageIndex + 1);
      } catch {
        problems.push(`Page ${pageIndex + 1} could not be read for verification.`);
        continue;
      }

      // 1. A rasterised page has no text items. Anything left is a leak.
      try {
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join('')
          .trim();
        if (text.length > 0) {
          selectableTextPages.push(pageIndex);
          problems.push(
            `Page ${pageIndex + 1} still exposes ${text.length} characters of selectable text.`,
          );
        }
      } catch {
        problems.push(`The text layer of page ${pageIndex + 1} could not be read.`);
      }

      // 2. Look at the pixels the box is meant to hide.
      const pageBoxes = boxes.filter((box) => box.page === pageIndex);
      if (!pageBoxes.length) continue;
      try {
        const raster = await renderPageToBlob(doc, pageIndex, scale);
        const covered = await coveredRatio(raster.png, raster.width, raster.height, pageBoxes);
        if (covered === null) {
          pixelCheck = 'unavailable';
          continue;
        }
        boxesChecked += pageBoxes.length;
        if (covered > PIXEL_FAILURE_RATIO) {
          pixelCheck = 'failed';
          problems.push(
            `Page ${pageIndex + 1}: ${(covered * 100).toFixed(1)}% of a redaction box is not black.`,
          );
        }
      } catch (err) {
        pixelCheck = 'failed';
        problems.push(
          `The pixel check for page ${pageIndex + 1} could not be completed: ${err instanceof Error ? err.message : String(err)}.`,
        );
      }
    }
  } finally {
    doc.destroy();
  }

  if (pixelCheck === 'unavailable') {
    problems.push('The pixel check could not run here; open the file to confirm the boxes are black.');
  }

  return {
    ok: problems.length === 0,
    checkedPages: pages.length,
    boxesChecked,
    selectableTextPages,
    structuralClean,
    problems,
    pixelCheck,
    checkedAt: Date.now(),
  };
}

/** A human-readable summary for a toast or an export dialog. */
export function redactionReportLines(report: RedactionVerification): string[] {
  if (report.ok) {
    return [
      `Redaction verified: ${report.checkedPages} page${report.checkedPages === 1 ? '' : 's'} rasterised, no text layer, boxes black.`,
      `${report.boxesChecked} box${report.boxesChecked === 1 ? '' : 'es'} sampled pixel by pixel, and no metadata, bookmarks, attachments, layers or annotations remain.`,
    ];
  }
  return ['Redaction needs attention before this file is shared.', ...report.problems];
}

async function checkStructure(bytes: Uint8Array, problems: string[]): Promise<boolean> {
  let found = 0;
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    for (const name of DOCUMENT_TRACES) {
      if (doc.catalog.has(PDFName.of(name))) {
        found++;
        problems.push(`${name} survived the redaction cleanup.`);
      }
    }
    for (const page of doc.getPages()) {
      for (const name of PAGE_TRACES) {
        if (page.node.has(PDFName.of(name))) {
          found++;
          problems.push(`A page still carries /${name}.`);
        }
      }
    }
    const info = doc.context.lookupMaybe(doc.context.trailerInfo.Info, PDFDict);
    if (info && info.keys().length) {
      found++;
      problems.push('Document information survived the redaction cleanup.');
    }
  } catch {
    problems.push('The exported file could not be read for the structure check.');
    return false;
  }
  return found === 0;
}

/**
 * Read the page image and count how much of each inset box is brighter than
 * near black. Returns null when this environment has no 2D canvas.
 */
async function coveredRatio(
  png: Uint8Array,
  width: number,
  height: number,
  boxes: RedactionBox[],
): Promise<number | null> {
  // Without a 2D canvas this check cannot run at all, which is reported as
  // unavailable rather than as a failed redaction.
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  const blob = new Blob([png as unknown as BlobPart], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close?.();
    return null;
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();

  // The canvas keeps the bitmap's size after the bitmap is closed. The raster
  // keeps the page's aspect but its pixel size may be a tidied integer version
  // of width x height, so scale each axis separately.
  const factorX = canvas.width / Math.max(width, 1);
  const factorY = canvas.height / Math.max(height, 1);
  let lit = 0;
  let total = 0;
  for (const box of boxes) {
    // Inset by two pixels so the box border itself is not counted.
    const x = Math.max(0, Math.round(box.x * factorX) + 2);
    const y = Math.max(0, Math.round(box.y * factorY) + 2);
    const w = Math.max(0, Math.round(box.width * factorX) - 4);
    const h = Math.max(0, Math.round(box.height * factorY) - 4);
    if (w < 1 || h < 1) continue;
    const data = ctx.getImageData(x, y, w, h).data;
    for (let i = 0; i < data.length; i += 4) {
      total++;
      const luminance = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
      if (luminance > 40) lit++;
    }
  }
  return total === 0 ? null : lit / total;
}
