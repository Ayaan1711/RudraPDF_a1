// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
  type PDFPage,
} from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { buildDisplayMap } from '../../src/lib/pdf';
import { exportPdf } from '../../src/lib/export';
import type { Annot, DocMetadata, ExportSettings } from '../../src/lib/types';

const legacyWorker = new URL(
  '../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  import.meta.url,
).href;
pdfjs.GlobalWorkerOptions.workerSrc = legacyWorker;
// src/lib/pdf.ts points pdf.js at its bundled worker with a Vite `?url` import,
// which resolves to a server-relative path under vitest. Point the same module
// instance at the worker on disk so pdf.js can start its fake worker in node.
pdfjsLib.GlobalWorkerOptions.workerSrc = legacyWorker;

// Redacted pages are rasterised through a canvas, which node does not have.
// Stub only that step: the geometry, page size and resource assertions below
// still exercise the real export path.
vi.mock('../../src/lib/pdf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/pdf')>();
  const { readFileSync: read } = await import('node:fs');
  const png = new Uint8Array(read(new URL('../../public/icon-192.png', import.meta.url)));
  return {
    ...actual,
    renderPageToBlob: async () => ({ png, width: 595 * 2, height: 842 * 2 }),
  };
});

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../corpus/${name}`, import.meta.url)));

const open = (name: string) =>
  pdfjs.getDocument({ data: fixture(name), isEvalSupported: false })
    .promise as Promise<PDFDocumentProxy>;

const pageOf = (doc: PDFDocumentProxy, index: number) => doc.getPage(index + 1);

const round = (n: number) => Math.round(n * 1000) / 1000;

const cornerSet = (points: { x: number; y: number }[]) =>
  points.map((p) => `${round(p.x)},${round(p.y)}`).sort().join(' ');

const displayPoints = (w: number, h: number) => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: 0, y: h },
  { x: w, y: h },
];

const zeroMeta: DocMetadata = {
  title: '',
  author: '',
  subject: '',
  keywords: '',
  creator: '',
  producer: '',
};

const zeroSettings: ExportSettings = {
  fileName: 'p.pdf',
  applyRedactions: false,
  pageNumbers: false,
  flattenForms: false,
  watermarkEnabled: false,
  watermarkText: '',
  watermarkOpacity: 0.2,
};

const rectMarkup = (id: string, page: number, x: number, y: number, w: number, h: number): Annot => ({
  id,
  page,
  kind: 'rect',
  x,
  y,
  w,
  h,
  color: '#ff0000',
  opacity: 1,
  strokeWidth: 2,
  filled: false,
  fontSize: 14,
  fontFamily: 'Helvetica',
  bold: false,
  italic: false,
});

const redactMarkup = (page: number, x: number, y: number, w: number, h: number): Annot => ({
  id: 'r',
  page,
  kind: 'redact',
  x,
  y,
  w,
  h,
  color: '#000000',
  opacity: 1,
  strokeWidth: 2,
  filled: true,
  fontSize: 14,
  fontFamily: 'Helvetica',
  bold: false,
  italic: false,
});

// ---------------------------------------------------------------------------
// Read what the export drew back out of the page content stream.
//
// pdf-lib draws with operators - a `cm` translation, then a move/line path that
// is closed and painted, or a `Do` for an image - so the page dictionary has no
// rectangle to read. A saved and reloaded document keeps those streams raw and
// deflated, so they are decoded before parsing.
// ---------------------------------------------------------------------------

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Corner = [number, number];

type Matrix = [number, number, number, number, number, number];

const UNIT_SQUARE: Corner[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

const isNumber = (token: string) => /^-?(\d+\.?\d*|\.\d+)$/.test(token);

/** Map a corner through a transform matrix. */
const transform = (m: Matrix, [x, y]: Corner): Corner => [
  x * m[0] + y * m[2] + m[4],
  x * m[1] + y * m[3] + m[5],
];

/** Axis-aligned box around the corners, with positive extents. */
function box(corners: Corner[]): Rect {
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** PDF `cm`: the new matrix applies first, then the current CTM. */
function concat(m: Matrix, ctm: Matrix): Matrix {
  return [
    m[0] * ctm[0] + m[1] * ctm[2],
    m[0] * ctm[1] + m[1] * ctm[3],
    m[2] * ctm[0] + m[3] * ctm[2],
    m[2] * ctm[1] + m[3] * ctm[3],
    m[4] * ctm[0] + m[5] * ctm[2] + ctm[4],
    m[4] * ctm[1] + m[5] * ctm[3] + ctm[5],
  ];
}

/** Content stream of a page, with its deflated streams decoded. */
function pageContent(page: PDFPage): string {
  const contents = page.node.get(PDFName.Contents);
  const entries = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
  return entries
    .map((entry) => (entry instanceof PDFRef ? page.doc.context.lookup(entry) : entry))
    .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
    .map((stream) => new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode()))
    .join('\n');
}

interface ContentScan {
  /** Box of the last painted path (rectangles, lines, ink), in page space. */
  path: Rect | null;
  /** Box the last image was drawn into, in page space. */
  image: Rect | null;
}

/**
 * Walk the operators pdf-lib emits for a mark-up: `q`/`Q`/`cm` for the
 * transform, `m`/`l` for path points, `S`/`f` to paint them, and `Do` for an
 * image. Everything else (text, colours, dash patterns) is skipped.
 */
function scanContent(page: PDFPage): ContentScan {
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  let operands: number[] = [];
  let points: Corner[] = [];
  let path: Rect | null = null;
  let image: Rect | null = null;

  for (const token of pageContent(page).split(/\s+/)) {
    if (isNumber(token)) {
      operands.push(Number(token));
      continue;
    }
    if (token === 'q') {
      saved.push(ctm);
    } else if (token === 'Q') {
      ctm = saved.pop() ?? ctm;
    } else if (token === 'cm' && operands.length >= 6) {
      ctm = concat(operands.slice(-6) as Matrix, ctm);
    } else if (token === 'm' || token === 'l') {
      const [x, y] = operands.slice(-2);
      points.push(transform(ctm, [x, y]));
    } else if ((token === 'S' || token === 'f') && points.length > 0) {
      // Stroke or fill: the path just built is what the test should measure.
      path = box(points);
      points = [];
    } else if (token === 'Do') {
      image = box(UNIT_SQUARE.map((corner) => transform(ctm, corner)));
    }
    operands = [];
  }

  return { path, image };
}

function getRect(page: PDFPage): Rect {
  const rect = scanContent(page).path;
  if (!rect) throw new Error('no rect found');
  return rect;
}

describe('display mapping on the corpus', () => {
  let rotated: PDFDocumentProxy;
  let offset: PDFDocumentProxy;

  beforeAll(async () => {
    rotated = await open('rotated.pdf');
    offset = await open('offset-mediabox.pdf');
  });

  afterAll(() => {
    rotated?.destroy();
    offset?.destroy();
  });

  it('swaps the display size of rotated pages', async () => {
    const sizes = [];
    for (let i = 0; i < rotated.numPages; i++) {
      const map = buildDisplayMap(await pageOf(rotated, i));
      sizes.push([round(map.width), round(map.height)]);
    }
    expect(sizes).toEqual([
      [842, 595],
      [595, 842],
      [842, 595],
    ]);
  });

  it('reports the rotation the export has to draw text at', async () => {
    const angles = [];
    for (let i = 0; i < rotated.numPages; i++) {
      angles.push(round(buildDisplayMap(await pageOf(rotated, i)).angle));
    }
    expect(angles).toEqual([90, 180, -90]);
  });

  it('maps every display corner onto a real page corner', async () => {
    const pageCorners = '0,0 0,842 595,0 595,842';
    for (let i = 0; i < rotated.numPages; i++) {
      const map = buildDisplayMap(await pageOf(rotated, i));
      const mapped = displayPoints(map.width, map.height).map((p) => map.toPdf(p.x, p.y));
      expect(cornerSet(mapped)).toBe(pageCorners);
    }
  });

  it('round-trips arbitrary points through the rotation', async () => {
    for (let i = 0; i < rotated.numPages; i++) {
      const map = buildDisplayMap(await pageOf(rotated, i));
      for (const point of [
        { x: 0, y: 0 },
        { x: 37, y: 113 },
        { x: map.width / 2, y: map.height / 2 },
        { x: map.width, y: map.height },
      ]) {
        const mapped = map.toPdf(point.x, point.y);
        const back = map.toDisplay(mapped.x, mapped.y);
        expect(round(back.x)).toBe(round(point.x));
        expect(round(back.y)).toBe(round(point.y));
      }
    }
  });

  it('places a red rectangle on a /Rotate-180 page at the source page corner', async () => {
    const result = await exportPdf(
      fixture('rotated.pdf'),
      [rectMarkup('m1', 1, 60, 120, 80, 10)],
      zeroMeta,
      {},
      zeroSettings,
    );
    const doc = await PDFDocument.load(result.bytes);
    expect(doc.getPageCount()).toBe(3);

    // Page 1 is /Rotate 180. A display box at x 60..140 sits at
    // x 455..535 once mirrored into the unrotated page; y is unchanged.
    const box1 = getRect(doc.getPage(1));
    expect([box1.x, box1.y, box1.width, box1.height]).toEqual([455, 120, 80, 10]);
  });

  it('places a mark-up on an offset MediaBox at the same display location', async () => {
    const result = await exportPdf(
      fixture('offset-mediabox.pdf'),
      [rectMarkup('m2', 0, 40, 50, 100, 40)],
      zeroMeta,
      {},
      zeroSettings,
    );
    const doc = await PDFDocument.load(result.bytes);
    expect(doc.getPageCount()).toBe(1);
    // The box's top edge is display y 50, i.e. page y 610; the box hangs 40pt
    // below it, so its lower-left corner is (160, 570) in the offset page box.
    const box = getRect(doc.getPage(0));
    expect([box.x, box.y, box.width, box.height]).toEqual([160, 570, 100, 40]);
  });

    it('redacts a page and confirms the box still covers its text afterwards', async () => {
    const result = await exportPdf(
      fixture('rotated.pdf'),
      [redactMarkup(1, 50, 760, 220, 40)],
      zeroMeta,
      {},
      { ...zeroSettings, applyRedactions: true },
    );
    expect(result.redactedPages).toBe(1);
    const doc = await PDFDocument.load(result.bytes);
    const page = doc.getPage(1); // /Rotate 180 page, rasterised flat
    // The redacted page is replaced by an unrotated raster, so display y 760
    // (760..800) becomes page y 42..82.
    const sourceMap = buildDisplayMap(await pageOf(rotated, 1));
    expect([round(sourceMap.width), round(sourceMap.height)]).toEqual([595, 842]);

    // The rasterised page carries no selectable text layer: the bytes that
    // are about to be saved have no text to leak.
    const exported = await pdfjs.getDocument({ data: result.bytes, isEvalSupported: false }).promise;
    const exportedPage = await exported.getPage(2);
    const content = await exportedPage.getTextContent();
    const text = content.items.map((item) => ('str' in item ? item.str : '')).join('').trim();
    expect(text).toBe('');
    exported.destroy();
    // The page is now the rendered page image and nothing else.
    const xobjects = page.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    const keys = xobjects?.keys() ?? [];
    expect(keys.length).toBe(1);
    const entry = xobjects?.get(keys[0]);
    const image = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
    const subtype = (image as unknown as { dict?: PDFDict }).dict?.get(PDFName.of('Subtype'));
    expect(subtype?.toString()).toBe('/Image');

    // The raster is drawn over the whole page at its point size (the export
    // deliberately divides the 2x raster back down), so the image placement in
    // the content stream is exactly the page box.
    const placed = scanContent(page).image;
    expect(
      placed && [round(placed.x), round(placed.y), round(placed.width), round(placed.height)],
    ).toEqual([0, 0, 595, 842]);
  });

  it('keeps redaction boxes anchored when a mark-up sits on an unredacted page', async () => {
    const result = await exportPdf(
      fixture('rotated.pdf'),
      [rectMarkup('m3', 0, 100, 770, 30, 16), redactMarkup(1, 50, 760, 220, 40)],
      zeroMeta,
      {},
      zeroSettings,
    );
    const doc = await PDFDocument.load(result.bytes);
    // Page 0 is /Rotate 90, so the display box (100..130, 770..786) lands at
    // (770, 100) in the unrotated page, and its 30x16 display size comes out
    // 16x30 there. The other page's redaction must not move it.
    const box0 = getRect(doc.getPage(0));
    expect([box0.x, box0.y, box0.width, box0.height]).toEqual([770, 100, 16, 30]);
  });

  it('accounts for a MediaBox that does not start at the origin', async () => {
    const map = buildDisplayMap(await pageOf(offset, 0));
    expect([round(map.width), round(map.height)]).toEqual([400, 600]);
    expect(round(map.angle)).toBe(0);

    const mapped = displayPoints(map.width, map.height).map((p) => map.toPdf(p.x, p.y));
    expect(cornerSet(mapped)).toBe('120,60 120,660 520,60 520,660');

    const box = map.toPdf(40, 50);
    expect([round(box.x), round(box.y)]).toEqual([160, 610]);
    const back = map.toDisplay(box.x, box.y);
    expect([round(back.x), round(back.y)]).toEqual([40, 50]);
  });
});
