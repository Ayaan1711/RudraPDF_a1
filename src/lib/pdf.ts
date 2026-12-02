import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import {
  PDFDocument,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  PDFRadioGroup,
  PDFOptionList,
  degrees,
} from 'pdf-lib';
import type { Annot, FormFieldInfo, FormValues, PageSize } from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy };

/** A rectangle in display space: page top-left origin, in points. */
export interface RasterRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Open bytes with pdf.js. Always pass a copy: pdf.js may transfer the buffer. */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const data = new Uint8Array(bytes);
  return pdfjsLib.getDocument({
    data,
    isEvalSupported: false,
    ...(password !== undefined ? { password } : {}),
  }).promise;
}

export async function pageDisplaySize(
  doc: PDFDocumentProxy,
  pageIndex: number,
): Promise<PageSize> {
  const page = await doc.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale: 1 });
  return { width: vp.width, height: vp.height };
}

export async function allPageSizes(doc: PDFDocumentProxy): Promise<PageSize[]> {
  const out: PageSize[] = [];
  for (let i = 0; i < doc.numPages; i++) out.push(await pageDisplaySize(doc, i));
  return out;
}

/**
 * Render a page into a canvas at `scale`, honouring device pixel ratio.
 * Returns the CSS pixel dimensions of the rendered page.
 */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageIndex: number,
  scale: number,
  canvas: HTMLCanvasElement,
): Promise<{ width: number; height: number }> {
  const page = await doc.getPage(pageIndex + 1);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const vp = page.getViewport({ scale: scale * dpr });
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  canvas.style.width = `${vp.width / dpr}px`;
  canvas.style.height = `${vp.height / dpr}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const task = page.render({ canvasContext: ctx, viewport: vp });
  await task.promise;
  ctx.restore();
  return { width: vp.width / dpr, height: vp.height / dpr };
}

export async function renderPageToBlob(
  doc: PDFDocumentProxy,
  pageIndex: number,
  scale: number,
  redactions: RasterRect[] = [],
): Promise<{ png: Uint8Array; width: number; height: number }> {
  const page = await doc.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  // Redaction boxes are painted into the page image before it is encoded, so
  // the pixels they cover are not in the file at all - not hidden behind a
  // rectangle drawn over them. Everything is in display space, which is the
  // orientation pdf.js just rendered.
  for (const rect of redactions) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    ctx.fillStyle = '#000000';
    ctx.fillRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale);
  }
  const blob: Blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode page image.'))), 'image/png'),
  );
  const buf = new Uint8Array(await blob.arrayBuffer());
  return { png: buf, width: vp.width, height: vp.height };
}

/** Render every page at `scale`, in viewer orientation, one after another. */
export async function renderAllPages(
  doc: PDFDocumentProxy,
  scale: number,
  onProgress?: (done: number, total: number) => void,
): Promise<{ png: Uint8Array; width: number; height: number }[]> {
  const pages: { png: Uint8Array; width: number; height: number }[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    pages.push(await renderPageToBlob(doc, i, scale));
    onProgress?.(i + 1, doc.numPages);
  }
  return pages;
}

export interface TextHit {
  page: number;
  snippet: string;
  index: number;
}

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');

export async function searchPdf(
  doc: PDFDocumentProxy,
  query: string,
  limitPerPage = 6,
  ocrPages?: string[],
): Promise<TextHit[]> {
  const q = normalize(query.trim());
  if (!q) return [];
  const hits: TextHit[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const content = await page.getTextContent();
    const native = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ');
    const recognised = ocrPages?.[i]?.replace(/\s+/g, ' ').trim() ?? '';
    const text = native.trim().length < 12 && recognised ? recognised : native;
    const hay = text.toLowerCase();
    let from = 0;
    let count = 0;
    while (count < limitPerPage) {
      const at = hay.indexOf(q, from);
      if (at < 0) break;
      const start = Math.max(0, at - 45);
      const end = Math.min(text.length, at + q.length + 55);
      hits.push({
        page: i,
        snippet: `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${
          end < text.length ? '…' : ''
        }`,
        index: hits.length,
      });
      from = at + q.length;
      count++;
    }
  }
  return hits;
}

/* -------------------------------------------------------------------------- */
/*                               page operations                              */
/* -------------------------------------------------------------------------- */

async function saveDoc(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: true });
}

export async function rotatePdfPage(bytes: Uint8Array, pageIndex: number): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const page = doc.getPage(pageIndex);
  page.setRotation(degrees((page.getRotation().angle + 90) % 360));
  return saveDoc(doc);
}

export async function deletePdfPages(
  bytes: Uint8Array,
  indices: number[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const unique = [...new Set(indices)].sort((a, b) => b - a);
  for (const index of unique) {
    if (doc.getPageCount() <= 1) break;
    if (index >= 0 && index < doc.getPageCount()) doc.removePage(index);
  }
  return saveDoc(doc);
}

export async function movePdfPage(
  bytes: Uint8Array,
  from: number,
  to: number,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const count = doc.getPageCount();
  if (from === to || from < 0 || to < 0 || from >= count || to >= count) return bytes;
  const page = doc.getPage(from);
  doc.removePage(from);
  doc.insertPage(to, page);
  return saveDoc(doc);
}

export async function duplicatePdfPage(
  bytes: Uint8Array,
  pageIndex: number,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const [copy] = await doc.copyPages(doc, [pageIndex]);
  doc.insertPage(pageIndex + 1, copy);
  return saveDoc(doc);
}

export async function insertBlankPage(
  bytes: Uint8Array,
  afterIndex: number,
  size?: PageSize,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const page = doc.insertPage(
    afterIndex + 1,
    size ? [size.width, size.height] : undefined,
  );
  page.setRotation(degrees(0));
  return saveDoc(doc);
}

export async function mergePdf(
  baseBytes: Uint8Array,
  extraBytes: Uint8Array,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(baseBytes, { ignoreEncryption: true });
  const extra = await PDFDocument.load(extraBytes, { ignoreEncryption: true });
  const pages = await doc.copyPages(extra, extra.getPageIndices());
  pages.forEach((p) => doc.addPage(p));
  return saveDoc(doc);
}

export async function extractPdfPages(
  bytes: Uint8Array,
  indices: number[],
): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, indices);
  pages.forEach((p) => out.addPage(p));
  return saveDoc(out);
}

/* -------------------------------------------------------------------------- */
/*                             annotations ↔ PDF                              */
/* -------------------------------------------------------------------------- */

export interface DisplayMap {
  width: number;
  height: number;
  angle: number;
  toPdf: (x: number, y: number) => { x: number; y: number };
  toDisplay: (x: number, y: number) => { x: number; y: number };
}

export function buildDisplayMap(page: PDFPageProxy): DisplayMap {
  const vp = page.getViewport({ scale: 1 });
  const toPdf = (x: number, y: number) => {
    const [px, py] = vp.convertToPdfPoint(x, y);
    return { x: px, y: py };
  };
  const origin = toPdf(0, 0);
  const right = toPdf(100, 0);
  const angle = (Math.atan2(right.y - origin.y, right.x - origin.x) * 180) / Math.PI;
  return {
    width: vp.width,
    height: vp.height,
    angle,
    toPdf,
    toDisplay: (x, y) => {
      const [dx, dy] = vp.convertToViewportPoint(x, y);
      return { x: dx, y: dy };
    },
  };
}

/**
 * Re-map annotations from the old visual layout of a page to its new visual
 * layout after a /Rotate change, so markups stay where the user placed them.
 */
export async function remapAnnotationsAfterRotate(
  before: Uint8Array,
  after: Uint8Array,
  pageIndex: number,
  annotations: Annot[],
): Promise<Annot[]> {
  const oldDoc = await openPdf(before);
  const newDoc = await openPdf(after);
  try {
    const oldMap = buildDisplayMap(await oldDoc.getPage(pageIndex + 1));
    const newMap = buildDisplayMap(await newDoc.getPage(pageIndex + 1));
    return annotations.map((a) => {
      if (a.page !== pageIndex) return a;
      const mapPoint = (p: { x: number; y: number }) => {
        const pdf = oldMap.toPdf(p.x, p.y);
        return newMap.toDisplay(pdf.x, pdf.y);
      };
      if (a.kind === 'ink') {
        return {
          ...a,
          points: (a.points ?? []).map(mapPoint),
          ...recomputeInkBox(a, newMap, oldMap),
        };
      }
      if (a.kind === 'line' || a.kind === 'arrow') {
        const p1 = mapPoint({ x: a.x1 ?? a.x, y: a.y1 ?? a.y });
        const p2 = mapPoint({ x: a.x2 ?? a.x + a.w, y: a.y2 ?? a.y + a.h });
        return { ...a, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: Math.min(p1.x, p2.x), y: Math.min(p1.y, p2.y), w: Math.abs(p2.x - p1.x), h: Math.abs(p2.y - p1.y) };
      }
      const corners = [
        mapPoint({ x: a.x, y: a.y }),
        mapPoint({ x: a.x + a.w, y: a.y }),
        mapPoint({ x: a.x + a.w, y: a.y + a.h }),
        mapPoint({ x: a.x, y: a.y + a.h }),
      ];
      const xs = corners.map((c) => c.x);
      const ys = corners.map((c) => c.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { ...a, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    });
  } finally {
    oldDoc.destroy();
    newDoc.destroy();
  }
}

function recomputeInkBox(a: Annot, _newMap: DisplayMap, _oldMap: DisplayMap) {
  const pts = a.points ?? [];
  if (!pts.length) return {};
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}

/* -------------------------------------------------------------------------- */
/*                                   forms                                    */
/* -------------------------------------------------------------------------- */

export interface FormReadResult {
  fields: FormFieldInfo[];
  values: FormValues;
}

export async function readFormFields(bytes: Uint8Array): Promise<FormReadResult> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const fields: FormFieldInfo[] = [];
  const values: FormValues = {};
  let form;
  try {
    form = doc.getForm();
  } catch {
    return { fields, values };
  }
  for (const field of form.getFields()) {
    const name = field.getName();
    try {
      if (field instanceof PDFTextField) {
        const value = field.getText() ?? '';
        fields.push({ name, type: 'text', value, options: [], multiline: field.isMultiline(), readOnly: false });
        values[name] = value;
      } else if (field instanceof PDFCheckBox) {
        const value = field.isChecked();
        fields.push({ name, type: 'checkbox', value, options: [], multiline: false, readOnly: false });
        values[name] = value;
      } else if (field instanceof PDFDropdown) {
        const options = field.getOptions();
        const value = field.getSelected()[0] ?? '';
        fields.push({ name, type: 'dropdown', value, options, multiline: false, readOnly: false });
        values[name] = value;
      } else if (field instanceof PDFRadioGroup) {
        const options = field.getOptions();
        const value = field.getSelected() ?? '';
        fields.push({ name, type: 'radio', value, options, multiline: false, readOnly: false });
        values[name] = value;
      } else if (field instanceof PDFOptionList) {
        const options = field.getOptions();
        const value = field.getSelected();
        fields.push({ name, type: 'optionlist', value, options, multiline: false, readOnly: false });
        values[name] = value;
      } else if (/Button|Signature/.test(field.constructor.name)) {
        fields.push({ name, type: 'button', value: false, options: [], multiline: false, readOnly: false });
      } else {
        fields.push({ name, type: 'unknown', value: '', options: [], multiline: false, readOnly: false });
      }
    } catch {
      fields.push({ name, type: 'unknown', value: '', options: [], multiline: false, readOnly: false });
    }
  }
  return { fields, values };
}
