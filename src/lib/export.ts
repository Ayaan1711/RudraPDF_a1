import {
  PDFDocument,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  PDFRadioGroup,
  PDFOptionList,
  StandardFonts,
  LineCapStyle,
  degrees,
  rgb,
} from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { buildDisplayMap, openPdf, renderPageToBlob } from './pdf';
import type { DisplayMap } from './pdf';
import type {
  Annot,
  DocMetadata,
  ExportSettings,
  FormValues,
} from './types';
import { hexToRgb } from './geometry';
import { stripRedactionTraces } from './redaction';
import { verifyRedaction } from './redactionReport';
import type { RedactionBox, RedactionVerification } from './redactionReport';
import { isWinAnsiText, rasterizeText } from './textImage';
import type { RasterTextOptions } from './textImage';

const color = (hex: string) => {
  const { r, g, b } = hexToRgb(hex);
  return rgb(r, g, b);
};

/** WinAnsi-safe text. Standard PDF fonts cannot encode every Unicode range. */
export function sanitizeText(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\u0000-\u00ff]/g, '?');
}

export function hasUnsupportedText(annotations: Annot[]): boolean {
  return annotations.some(
    (a) => (a.kind === 'text' || a.kind === 'note') && !!a.text && !isWinAnsiText(a.text),
  );
}

type FontKey = `${string}|${boolean}|${boolean}`;

function standardFontName(family: string, bold: boolean, italic: boolean): StandardFonts {
  if (family === 'Times') {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (family === 'Courier') {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

class FontBank {
  private cache = new Map<FontKey, PDFFont>();

  readonly rasters = new Map<string, RasterTextRun>();

  constructor(private doc: PDFDocument) {}

  get document(): PDFDocument {
    return this.doc;
  }

  async get(family: string, bold: boolean, italic: boolean): Promise<PDFFont> {
    const key: FontKey = `${family}|${bold}|${italic}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const font = await this.doc.embedFont(standardFontName(family, bold, italic));
    this.cache.set(key, font);
    return font;
  }
}

function wrapPdfText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = sanitizeText(text);
  const lines: string[] = [];
  for (const raw of clean.split('\n')) {
    if (raw === '') {
      lines.push('');
      continue;
    }
    const words = raw.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      if (!word) continue;
      const candidate = line + word;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(candidate, size);
      } catch {
        width = candidate.length * size * 0.5;
      }
      if (width > maxWidth && line.trim() !== '') {
        lines.push(line.trimEnd());
        line = word.trimStart();
      } else {
        line = candidate;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines.length ? lines : [''];
}

function pdfBox(m: DisplayMap, x: number, y: number, w: number, h: number) {
  const corners = [
    m.toPdf(x, y),
    m.toPdf(x + w, y),
    m.toPdf(x + w, y + h),
    m.toPdf(x, y + h),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}

async function drawTextAnnot(
  page: PDFPage,
  map: DisplayMap,
  a: Annot,
  fonts: FontBank,
) {
  const text = a.text ?? '';
  if (!isWinAnsiText(text)) {
    // No standard font has these glyphs, so the browser draws them and the
    // block is placed where the text itself would have been drawn.
    const run = await rasterRun(fonts, {
      text,
      maxWidth: Math.max(a.w - 2, 10),
      fontSize: a.fontSize,
      lineHeight: a.fontSize * 1.28,
      ascent: a.fontSize * 0.98,
      fontFamily: a.fontFamily,
      bold: a.bold,
      italic: a.italic,
      color: a.color,
    });
    placeRaster(page, map, run, a.x + 1, a.y + a.fontSize * 0.98, map.angle, a.opacity);
    return;
  }
  const font = await fonts.get(a.fontFamily, a.bold, a.italic);
  const w = Math.max(a.w, 12);
  const lines = wrapPdfText(text, font, a.fontSize, w);
  const lineHeight = a.fontSize * 1.28;
  const fill = color(a.color);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    const displayY = a.y + a.fontSize * 0.98 + i * lineHeight;
    const p = map.toPdf(a.x + 1, displayY);
    try {
      page.drawText(lines[i], {
        x: p.x,
        y: p.y,
        size: a.fontSize,
        font,
        color: fill,
        opacity: a.opacity,
        rotate: degrees(map.angle),
      });
    } catch {
      /* Skip a line that the chosen standard font cannot encode. */
    }
  }
}

async function drawImageAnnot(
  doc: PDFDocument,
  page: PDFPage,
  map: DisplayMap,
  a: Annot,
  cache: Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>,
) {
  const data = a.imageData;
  if (!data) return;
  let embedded = cache.get(data);
  if (!embedded) {
    const base64 = data.split(',')[1] ?? '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    embedded = data.startsWith('data:image/jpeg')
      ? await doc.embedJpg(bytes)
      : await doc.embedPng(bytes);
    cache.set(data, embedded);
  }
  const anchor = map.toPdf(a.x, a.y + a.h);
  page.drawImage(embedded, {
    x: anchor.x,
    y: anchor.y,
    width: a.w,
    height: a.h,
    opacity: a.opacity,
    rotate: degrees(map.angle),
  });
}

async function drawNote(
  page: PDFPage,
  map: DisplayMap,
  a: Annot,
  fonts: FontBank,
) {
  const box = pdfBox(map, a.x, a.y, a.w, a.h);
  page.drawRectangle({
    ...box,
    color: color('#fff7c2'),
    borderColor: color('#e0b400'),
    borderWidth: 1,
    opacity: 1,
    borderOpacity: 1,
  });
  if (!isWinAnsiText(a.text ?? '')) {
    const size = Math.min(a.fontSize, 11);
    const lineHeight = size * 1.32;
    const run = await rasterRun(fonts, {
      text: a.text ?? '',
      maxWidth: Math.max(a.w - 10, 10),
      fontSize: size,
      lineHeight,
      ascent: size,
      fontFamily: 'Helvetica',
      bold: false,
      italic: false,
      color: '#3b2f00',
      maxLines: Math.max(1, Math.floor((a.h - 8) / lineHeight)),
    });
    placeRaster(page, map, run, a.x + 5, a.y + 5 + size, map.angle, 1);
    return;
  }
  const font = await fonts.get('Helvetica', false, false);
  const size = Math.min(a.fontSize, 11);
  const lines = wrapPdfText(a.text ?? '', font, size, Math.max(a.w - 10, 10));
  const lineHeight = size * 1.32;
  const maxLines = Math.max(1, Math.floor((a.h - 8) / lineHeight));
  for (let i = 0; i < Math.min(lines.length, maxLines); i++) {
    if (!lines[i]) continue;
    const p = map.toPdf(a.x + 5, a.y + 5 + size + i * lineHeight);
    page.drawText(lines[i], {
      x: p.x,
      y: p.y,
      size,
      font,
      color: color('#3b2f00'),
      rotate: degrees(map.angle),
    });
  }
}

async function drawAnnotation(
  doc: PDFDocument,
  page: PDFPage,
  map: DisplayMap,
  a: Annot,
  fonts: FontBank,
  imageCache: Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>,
) {
  switch (a.kind) {
    case 'highlight': {
      const box = pdfBox(map, a.x, a.y, a.w, a.h);
      page.drawRectangle({
        ...box,
        color: color(a.color),
        opacity: Math.min(a.opacity, 0.55),
      });
      break;
    }
    case 'redact': {
      const box = pdfBox(map, a.x, a.y, a.w, a.h);
      page.drawRectangle({ ...box, color: rgb(0, 0, 0), opacity: 1 });
      break;
    }
    case 'rect': {
      const box = pdfBox(map, a.x, a.y, a.w, a.h);
      page.drawRectangle({
        ...box,
        color: a.filled ? color(a.color) : undefined,
        opacity: a.filled ? a.opacity : undefined,
        borderColor: color(a.color),
        borderWidth: a.strokeWidth,
        borderOpacity: a.opacity,
      });
      break;
    }
    case 'ellipse': {
      const box = pdfBox(map, a.x, a.y, a.w, a.h);
      page.drawEllipse({
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        xScale: Math.max(box.width / 2, 0.5),
        yScale: Math.max(box.height / 2, 0.5),
        color: a.filled ? color(a.color) : undefined,
        opacity: a.filled ? a.opacity : undefined,
        borderColor: color(a.color),
        borderWidth: a.strokeWidth,
        borderOpacity: a.opacity,
      });
      break;
    }
    case 'line':
    case 'arrow': {
      const start = map.toPdf(a.x1 ?? a.x, a.y1 ?? a.y);
      const end = map.toPdf(a.x2 ?? a.x + a.w, a.y2 ?? a.y + a.h);
      page.drawLine({
        start,
        end,
        thickness: a.strokeWidth,
        color: color(a.color),
        opacity: a.opacity,
        lineCap: LineCapStyle.Round,
      });
      if (a.kind === 'arrow') {
        const dx = (a.x2 ?? 0) - (a.x1 ?? 0);
        const dy = (a.y2 ?? 0) - (a.y1 ?? 0);
        const len = Math.hypot(dx, dy) || 1;
        const headLen = Math.max(8, a.strokeWidth * 4);
        const angle = Math.atan2(dy, dx);
        for (const spread of [Math.PI - 0.45, Math.PI + 0.45]) {
          const hx = (a.x2 ?? 0) + Math.cos(angle + spread) * headLen;
          const hy = (a.y2 ?? 0) + Math.sin(angle + spread) * headLen;
          const hp = map.toPdf(hx, hy);
          page.drawLine({
            start: end,
            end: hp,
            thickness: a.strokeWidth,
            color: color(a.color),
            opacity: a.opacity,
            lineCap: LineCapStyle.Round,
          });
        }
        void len;
      }
      break;
    }
    case 'ink': {
      const pts = a.points ?? [];
      for (let i = 1; i < pts.length; i++) {
        page.drawLine({
          start: map.toPdf(pts[i - 1].x, pts[i - 1].y),
          end: map.toPdf(pts[i].x, pts[i].y),
          thickness: a.strokeWidth,
          color: color(a.color),
          opacity: a.opacity,
          lineCap: LineCapStyle.Round,
        });
      }
      break;
    }
    case 'text':
      await drawTextAnnot(page, map, a, fonts);
      break;
    case 'note':
      await drawNote(page, map, a, fonts);
      break;
    case 'image':
      await drawImageAnnot(doc, page, map, a, imageCache);
      break;
  }
}

type EmbeddedImage = Awaited<ReturnType<PDFDocument['embedPng']>>;

interface RasterTextRun {
  image: EmbeddedImage;
  width: number;
  height: number;
  ascent: number;
}

function rasterKey(options: RasterTextOptions): string {
  return [
    options.text,
    options.maxWidth,
    options.fontSize,
    options.lineHeight,
    options.fontFamily,
    options.bold,
    options.italic,
    options.color,
    options.ascent ?? '',
    options.maxLines ?? '',
    options.wrap ?? true,
  ].join('|');
}

/** One image per distinct run of non-WinAnsi text, reused across pages. */
async function rasterRun(fonts: FontBank, options: RasterTextOptions): Promise<RasterTextRun> {
  const key = rasterKey(options);
  const cached = fonts.rasters.get(key);
  if (cached) return cached;
  const block = await rasterizeText(options);
  const run: RasterTextRun = {
    image: await fonts.document.embedPng(block.png),
    width: block.width,
    height: block.height,
    ascent: block.ascent,
  };
  fonts.rasters.set(key, run);
  return run;
}

/**
 * Place a rasterised block so its first baseline starts where the same text
 * would have been drawn with a standard font, rotation included.
 */
function placeRaster(
  page: PDFPage,
  map: DisplayMap,
  run: RasterTextRun,
  x: number,
  baselineY: number,
  rotation: number,
  opacity: number,
): void {
  const anchor = map.toPdf(x, baselineY);
  const angle = (rotation * Math.PI) / 180;
  const belowBaseline = run.height - run.ascent;
  page.drawImage(run.image, {
    x: anchor.x + Math.sin(angle) * belowBaseline,
    y: anchor.y - Math.cos(angle) * belowBaseline,
    width: run.width,
    height: run.height,
    rotate: degrees(rotation),
    opacity,
  });
}

/**
 * Put recognised text into the page as an invisible layer, so an OCR'd scan can
 * be searched and copied in any reader while the page still looks like the scan.
 * The standard PDF fonts only cover WinAnsi, so a line they cannot encode is
 * left out (and mentioned once) rather than turned into question marks.
 */
async function drawOcrLayer(
  page: PDFPage,
  map: DisplayMap,
  text: string,
  fonts: FontBank,
  warnings: string[],
): Promise<void> {
  const font = await fonts.get('Helvetica', false, false);
  const size = 8;
  const lineHeight = size * 1.4;
  const maxWidth = Math.max(40, map.width - 48);
  const maxLines = Math.max(1, Math.floor((map.height - 48) / lineHeight));
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    let width = 0;
    try {
      width = font.widthOfTextAtSize(sanitizeText(candidate), size);
    } catch {
      width = candidate.length * size * 0.5;
    }
    if (width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);

  let drawn = 0;
  for (const [index, value] of lines.entries()) {
    if (!isWinAnsiText(value)) continue;
    const at = map.toPdf(24, 40 + index * lineHeight);
    page.drawText(sanitizeText(value), {
      x: at.x,
      y: at.y,
      size,
      font,
      color: rgb(0, 0, 0),
      opacity: 0,
      rotate: degrees(map.angle),
    });
    drawn++;
  }
  if (!drawn) {
    warnings.push(nameOcrWarning());
  }
}

function nameOcrWarning(): string {
  return 'A page of recognised text could not be added to the searchable layer: standard PDF fonts cannot encode it.';
}

function applyMetadata(doc: PDFDocument, meta: DocMetadata) {
  try {
    if (meta.title) doc.setTitle(meta.title);
    if (meta.author) doc.setAuthor(meta.author);
    if (meta.subject) doc.setSubject(meta.subject);
    if (meta.keywords) doc.setKeywords(meta.keywords.split(',').map((k) => k.trim()).filter(Boolean));
    doc.setCreator(meta.creator || 'RudraPDF');
    doc.setProducer(meta.producer || 'RudraPDF (free & open)');
  } catch {
    /* metadata is best-effort */
  }
}

function applyFormValues(doc: PDFDocument, values: FormValues) {
  let form;
  try {
    form = doc.getForm();
  } catch {
    return;
  }
  for (const field of form.getFields()) {
    const name = field.getName();
    if (!(name in values)) continue;
    const value = values[name];
    try {
      if (field instanceof PDFTextField) field.setText(sanitizeText(String(value ?? '')));
      else if (field instanceof PDFCheckBox) {
        if (value) field.check();
        else field.uncheck();
      } else if (field instanceof PDFDropdown) {
        if (typeof value === 'string' && value) field.select(value);
      } else if (field instanceof PDFRadioGroup) {
        if (typeof value === 'string' && value) field.select(value);
      } else if (field instanceof PDFOptionList) {
        const list = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];
        if (list.length) field.select(list);
      }
    } catch {
      /* A field that cannot be set should not break the export. */
    }
  }
}

const A4 = { width: 595.28, height: 841.89 };
/** Redacted pages are rasterised at this multiple of their point size (144 dpi). */
const RASTER_SCALE = 2;

export interface ExportOptions {
  /**
   * Re-open the saved bytes and sample the page rasters. Only worth it for an
   * export that shows the report, because it renders the pages again.
   */
  verifyRedactions?: boolean;
}

export interface ExportResult {
  bytes: Uint8Array;
  redactedPages: number;
  warnings: string[];
  /** Present only when asked for: proof the boxes really came out black. */
  verification?: RedactionVerification;
}

export async function exportPdf(
  sourceBytes: Uint8Array,
  annotations: Annot[],
  meta: DocMetadata,
  formValues: FormValues,
  settings: ExportSettings,
  options: ExportOptions = {},
): Promise<ExportResult> {
  const warnings: string[] = [];
  const redactionPages = new Set(
    annotations.filter((a) => a.kind === 'redact').map((a) => a.page),
  );
  const applyingRedactions = settings.applyRedactions && redactionPages.size > 0;

  const base = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  applyFormValues(base, formValues);
  // A redacted export strips all annotations, so field widgets have to be baked
  // into the page first or their visible values would disappear with them.
  if (settings.flattenForms || applyingRedactions) {
    try {
      base.getForm().flatten();
    } catch {
      warnings.push('Some form fields could not be flattened.');
    }
  }
  const flatDoc = await base.save({ useObjectStreams: false });
  const jsDoc = await openPdf(flatDoc);
  const total = jsDoc.numPages;
  const rasterTargets = applyingRedactions ? redactionPages : new Set<number>();

  const rasters = new Map<number, { png: Uint8Array; width: number; height: number }>();
  // The boxes to burn into each raster, in display space - the same space the
  // editor draws in and the same orientation pdf.js renders.
  const redactionBoxes: RedactionBox[] = annotations
    .filter((a) => a.kind === 'redact')
    .map((a) => ({ page: a.page, x: a.x, y: a.y, width: a.w, height: a.h }));
  for (const pageIndex of rasterTargets) {
    if (pageIndex < 0 || pageIndex >= total) continue;
    const boxes = redactionBoxes.filter((box) => box.page === pageIndex);
    rasters.set(pageIndex, await renderPageToBlob(jsDoc, pageIndex, RASTER_SCALE, boxes));
  }

  const srcDoc = await PDFDocument.load(flatDoc, { ignoreEncryption: true });
  const srcJsDoc = await openPdf(flatDoc);
  const out = await PDFDocument.create();
  const fonts = new FontBank(out);
  const imageCache = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();
  const maps: DisplayMap[] = [];

  for (let i = 0; i < total; i++) {
    const raster = rasters.get(i);
    if (raster) {
      // The raster is captured above the page's point size for sharpness, so the
      // page keeps its real dimensions while the image is drawn at full pixel
      // resolution - otherwise the page would double and every mark-up placed on
      // it would land at half scale.
      const width = raster.width / RASTER_SCALE;
      const height = raster.height / RASTER_SCALE;
      const page = out.addPage([width, height]);
      page.setRotation(degrees(0));
      const img = await out.embedPng(raster.png);
      page.drawImage(img, { x: 0, y: 0, width, height });
      maps.push({
        width,
        height,
        angle: 0,
        toPdf: (x, y) => ({ x, y: height - y }),
        toDisplay: (x, y) => ({ x, y: height - y }),
      });
    } else {
      const [copied] = await out.copyPages(srcDoc, [i]);
      out.addPage(copied);
      maps.push(buildDisplayMap(await srcJsDoc.getPage(i + 1)));
    }
  }

  // Markups, watermark and page numbers.
  for (let i = 0; i < total; i++) {
    const map = maps[i];
    if (!map) continue;
    const page = out.getPage(i);
    // A redaction box on a rasterised page is already part of the pixels, so
    // drawing it again would only add a second copy to the file.
    const raster = rasters.get(i);
    const pageAnnots = annotations.filter(
      (a) => a.page === i && a.kind !== 'image' && !(raster && a.kind === 'redact'),
    );
    for (const a of pageAnnots) {
      await drawAnnotation(out, page, map, a, fonts, imageCache);
    }
    // Images last so they sit above their background-free boxes.
    for (const a of annotations.filter((x) => x.page === i && x.kind === 'image')) {
      await drawAnnotation(out, page, map, a, fonts, imageCache);
    }

    const pageText = settings.ocrText?.[i];
    if (pageText) await drawOcrLayer(page, map, pageText, fonts, warnings);

    const watermark = settings.watermarkEnabled ? settings.watermarkText.trim() : '';
    if (watermark && !isWinAnsiText(watermark)) {
      const size = Math.max(18, Math.min(map.width, map.height) * 0.09);
      const run = await rasterRun(fonts, {
        text: watermark,
        wrap: false,
        maxWidth: 0,
        fontSize: size,
        lineHeight: size * 1.2,
        ascent: size * 0.98,
        fontFamily: 'Helvetica',
        bold: true,
        italic: false,
        color: '#596680',
      });
      placeRaster(
        page,
        map,
        run,
        Math.max(6, (map.width - run.width) / 2),
        map.height / 2 + size * 0.35,
        map.angle + 45,
        settings.watermarkOpacity,
      );
    } else if (watermark) {
      const font = await fonts.get('Helvetica', true, false);
      const size = Math.max(18, Math.min(map.width, map.height) * 0.09);
      const text = sanitizeText(watermark);
      let width = text.length * size * 0.55;
      try {
        width = font.widthOfTextAtSize(text, size);
      } catch {
        /* fallback estimate */
      }
      const anchor = map.toPdf(Math.max(6, (map.width - width) / 2), map.height / 2 + size * 0.35);
      page.drawText(text, {
        x: anchor.x,
        y: anchor.y,
        size,
        font,
        color: rgb(0.35, 0.4, 0.5),
        opacity: settings.watermarkOpacity,
        rotate: degrees(map.angle + 45),
      });
    }

    if (settings.pageNumbers) {
      const font = await fonts.get('Helvetica', false, false);
      const size = 9;
      const label = `${i + 1} / ${total}`;
      let width = label.length * size * 0.5;
      try {
        width = font.widthOfTextAtSize(label, size);
      } catch {
        /* ignore */
      }
      const anchor = map.toPdf((map.width - width) / 2, map.height - 24);
      page.drawText(label, {
        x: anchor.x,
        y: anchor.y,
        size,
        font,
        color: rgb(0.35, 0.35, 0.4),
        rotate: degrees(map.angle),
      });
    }
  }

  // Guarantee at least one page exists.
  if (out.getPageCount() === 0) {
    out.addPage([A4.width, A4.height]);
    warnings.push('The document had no pages; an empty page was added.');
  }

  // A redacted export must not carry the covered text anywhere else in the
  // file, so metadata and the structures that can repeat it are removed.
  // A normal export writes the metadata the user edited instead.
  if (applyingRedactions) stripRedactionTraces(out);
  else applyMetadata(out, meta);

  jsDoc.destroy();
  srcJsDoc.destroy();
  const bytes = await out.save({ useObjectStreams: true });
  // Re-open the bytes that are about to be saved and check the raster inside
  // them, so the caller can say whether the boxes truly came out black.
  const verification =
    options.verifyRedactions && applyingRedactions
      ? await verifyRedaction(redactionBoxes, bytes)
      : undefined;
  return { bytes, redactedPages: rasters.size, warnings, verification };
}

export async function buildThumbnailPdf(bytes: Uint8Array): Promise<Uint8Array> {
  return bytes;
}
