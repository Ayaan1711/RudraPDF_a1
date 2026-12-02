import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { openPdf, renderPageToBlob } from './pdf';

/* -------------------------------------------------------------------------- */
/*                          shared PDF text extraction                        */
/* -------------------------------------------------------------------------- */

interface TextLine {
  y: number;
  x: number;
  text: string;
  size: number;
  bold: boolean;
}

export async function extractLines(doc: PDFDocumentProxy, pageIndex: number): Promise<TextLine[]> {
  const page = await doc.getPage(pageIndex + 1);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items: { x: number; y: number; text: string; size: number; bold: boolean }[] = [];
  for (const raw of content.items) {
    if (!('str' in raw) || !raw.str) continue;
    const item = raw as {
      str: string;
      transform: number[];
      fontName?: string;
      width?: number;
    };
    // Transform into display space so rotated pages behave sensibly.
    const tx = [
      viewport.transform[0] * item.transform[0] + viewport.transform[2] * item.transform[1],
      viewport.transform[1] * item.transform[0] + viewport.transform[3] * item.transform[1],
      viewport.transform[0] * item.transform[2] + viewport.transform[2] * item.transform[3],
      viewport.transform[1] * item.transform[2] + viewport.transform[3] * item.transform[3],
      viewport.transform[0] * item.transform[4] + viewport.transform[2] * item.transform[5] + viewport.transform[4],
      viewport.transform[1] * item.transform[4] + viewport.transform[3] * item.transform[5] + viewport.transform[5],
    ];
    const size = Math.max(6, Math.hypot(tx[2], tx[3]));
    items.push({
      x: tx[4],
      y: tx[5],
      text: item.str,
      size,
      bold: /bold|black|heavy|semibold/i.test(item.fontName ?? ''),
    });
  }

  items.sort((a, b) => (Math.abs(a.y - b.y) > 2.5 ? a.y - b.y : a.x - b.x));
  const lines: TextLine[] = [];
  for (const item of items) {
    const line = lines.find((l) => Math.abs(l.y - item.y) <= 2.5);
    if (line) {
      const gap = item.x - (line.x + line.text.length * 0);
      line.text += item.x - (line.x + estimateWidth(line.text, line.size, line.bold)) > 1 ? ` ${item.text}` : item.text;
      line.size = Math.max(line.size, item.size);
      line.bold = line.bold || item.bold;
      void gap;
    } else {
      lines.push({ y: item.y, x: item.x, text: item.text, size: item.size, bold: item.bold });
    }
  }
  return lines.filter((l) => l.text.trim().length > 0);
}

function estimateWidth(text: string, size: number, bold: boolean): number {
  return text.length * size * (bold ? 0.56 : 0.5);
}

export async function extractDocumentText(
  doc: PDFDocumentProxy,
  onProgress?: (done: number, total: number) => void,
  ocrPages?: string[],
): Promise<string> {
  const parts: string[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const content = await page.getTextContent();
    const native = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const recognised = ocrPages?.[i]?.replace(/\s+/g, ' ').trim() ?? '';
    const text = native.length < 12 && recognised ? recognised : native;
    parts.push(`--- Page ${i + 1} ---\n${text}`);
    onProgress?.(i + 1, doc.numPages);
  }
  return parts.join('\n\n');
}

/* -------------------------------------------------------------------------- */
/*                                PDF → Word                                  */
/* -------------------------------------------------------------------------- */

export async function pdfToDocx(
  doc: PDFDocumentProxy,
  ocrPages?: string[],
): Promise<Uint8Array> {
  const { Document, Packer, Paragraph, TextRun, PageBreak } = await import('docx');
  const children: import('docx').Paragraph[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const lines = await extractLines(doc, i);
    const nativeChars = lines.reduce((sum, line) => sum + line.text.trim().length, 0);
    const ocrText = ocrPages?.[i]?.trim();
    if (nativeChars < 20 && ocrText) {
      for (const raw of ocrText.split(/\n+/)) {
        const text = raw.trim();
        if (!text) continue;
        children.push(
          new Paragraph({
            spacing: { after: 80 },
            children: [new TextRun({ text, size: 22 })],
          }),
        );
      }
    } else {
      for (const line of lines) {
        children.push(
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: line.text,
                size: Math.round(line.size * 2),
                bold: line.bold,
              }),
            ],
          }),
        );
      }
    }
    if (i < doc.numPages - 1) children.push(new Paragraph({ children: [new PageBreak()] }));
  }
  if (!children.length) children.push(new Paragraph('This document has no extractable text.'));
  const file = new Document({
    creator: 'RudraPDF',
    title: 'Converted from PDF',
    sections: [{ properties: {}, children }],
  });
  const blob = await Packer.toBlob(file);
  return new Uint8Array(await blob.arrayBuffer());
}

/* -------------------------------------------------------------------------- */
/*                                PDF → Excel                                 */
/* -------------------------------------------------------------------------- */

export async function pdfToXlsx(
  doc: PDFDocumentProxy,
  ocrPages?: string[],
): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const points: { x: number; y: number; text: string; width: number }[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || !raw.str.trim()) continue;
      const item = raw as { str: string; transform: number[]; width?: number };
      const x = viewport.transform[0] * item.transform[4] + viewport.transform[2] * item.transform[5] + viewport.transform[4];
      const y = viewport.transform[1] * item.transform[4] + viewport.transform[3] * item.transform[5] + viewport.transform[5];
      const width = Math.abs(item.width ?? item.str.length * 5);
      points.push({ x, y, text: item.str, width });
    }
    points.sort((a, b) => (Math.abs(a.y - b.y) > 3 ? a.y - b.y : a.x - b.x));
    const rows: string[][] = [];
    const ocrText = ocrPages?.[i]?.trim();
    const nativeChars = points.reduce((sum, point) => sum + point.text.trim().length, 0);
    if (nativeChars < 20 && ocrText) {
      for (const line of ocrText.split(/\n+/)) {
        const text = line.trim();
        if (text) rows.push([text]);
      }
    } else {
    let currentY: number | null = null;
    let row: { x: number; text: string; width: number }[] = [];
    const flush = () => {
      if (!row.length) return;
      row.sort((a, b) => a.x - b.x);
      const cells: { x: number; end: number; text: string }[] = [];
      for (const part of row) {
        const text = part.text.trim();
        if (!text) continue;
        const last = cells[cells.length - 1];
        const gap = last ? part.x - last.end : Number.POSITIVE_INFINITY;
        // PDF text is often split into fragments mid-sentence. Only treat a
        // gap wide enough to be a table column as a new cell.
        if (last && gap < 10) {
          const needsSpace = gap > 1.5 && !last.text.endsWith(' ') && !text.startsWith(' ');
          last.text += `${needsSpace ? ' ' : ''}${text}`;
          last.end = Math.max(last.end, part.x + part.width);
        } else {
          cells.push({ x: part.x, end: part.x + part.width, text });
        }
      }
      while (cells.length && !cells[cells.length - 1].text) cells.pop();
      rows.push(cells.map((cell) => cell.text));
      row = [];
    };
    for (const p of points) {
      if (currentY === null || Math.abs(p.y - currentY) > 3) {
        flush();
        currentY = p.y;
      }
      row.push({ x: p.x, text: p.text, width: p.width });
    }
    flush();
    }
    const sheet = XLSX.utils.aoa_to_sheet(rows.length ? rows : [['(no extractable text)']]);
    sheet['!cols'] = Array.from({ length: Math.max(1, ...rows.map((r) => r.length)) }, () => ({ wch: 28 }));
    XLSX.utils.book_append_sheet(workbook, sheet, `Page ${i + 1}`.slice(0, 31));
  }
  const out = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

/* -------------------------------------------------------------------------- */
/*                              PDF → PowerPoint                              */
/* -------------------------------------------------------------------------- */

export async function pdfToPptx(doc: PDFDocumentProxy): Promise<Uint8Array> {
  const mod = await import('pptxgenjs');
  const PptxGenJS = mod.default;
  const pptx = new PptxGenJS();
  const first = await doc.getPage(1);
  const firstSize = first.getViewport({ scale: 1 });
  const slideWidth = 13.333;
  const slideHeight = (slideWidth * firstSize.height) / firstSize.width;
  pptx.defineLayout({ name: 'RUDRAPDF', width: slideWidth, height: slideHeight });
  pptx.layout = 'RUDRAPDF';
  pptx.author = 'RudraPDF';
  pptx.title = 'Converted from PDF';

  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const size = page.getViewport({ scale: 1 });
    const raster = await renderPageToBlob(doc, i, 1.6);
    let binary = '';
    const chunk = 0x8000;
    for (let j = 0; j < raster.png.length; j += chunk) {
      binary += String.fromCharCode(...raster.png.subarray(j, j + chunk));
    }
    const data = `image/png;base64,${btoa(binary)}`;
    const slide = pptx.addSlide();
    const w = slideWidth;
    const h = (slideWidth * size.height) / size.width;
    slide.addImage({ data, x: 0, y: 0, w, h });
  }
  const out = await pptx.write({ outputType: 'arraybuffer' });
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  if (out instanceof Uint8Array) return out;
  if (out instanceof Blob) return new Uint8Array(await out.arrayBuffer());
  return new Uint8Array(await (await fetch(String(out))).arrayBuffer());
}

/* -------------------------------------------------------------------------- */
/*                          Word / Excel / PPT → PDF                          */
/* -------------------------------------------------------------------------- */

const A4 = { width: 595.28, height: 841.89 };

// Standard PDF fonts only cover WinAnsi. Keep every supported character and
// degrade unsupported scripts instead of failing the whole conversion.
const WINANSI_EXTRAS = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ']);
const CHAR_REPLACEMENTS: Record<string, string> = {
  '\u00a0': ' ',
  '\u00ad': '-',
  '\u200b': '',
  '\u2011': '-',
  '\u2212': '-',
  '\u2190': '<-',
  '\u2192': '->',
  '\u2194': '<->',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2260': '!=',
  '\u2713': '[x]',
  '\u2714': '[x]',
  '\u2717': '[ ]',
  '\u0141': 'L',
  '\u0142': 'l',
  '\u0110': 'D',
  '\u0111': 'd',
};

function safeText(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFKC')) {
    const mapped = CHAR_REPLACEMENTS[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const cp = ch.codePointAt(0) ?? 0;
    if (ch === '\n' || ch === '\r' || ch === '\t' || cp < 0x20) {
      out += ' ';
    } else if (cp <= 0x7e || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRAS.has(ch)) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

async function newLayoutDoc(landscape = false): Promise<{
  doc: PDFDocument;
  font: PDFFont;
  bold: PDFFont;
  width: number;
  height: number;
}> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const width = landscape ? A4.height : A4.width;
  const height = landscape ? A4.width : A4.height;
  return { doc, font, bold, width, height };
}

function wrapWidth(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = safeText(text).split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function drawParagraph(
  page: PDFPage,
  text: string,
  font: PDFFont,
  size: number,
  x: number,
  y: number,
  maxWidth: number,
  color = rgb(0.1, 0.12, 0.16),
): number {
  let cursor = y;
  for (const line of wrapWidth(text || ' ', font, size, maxWidth)) {
    page.drawText(line, { x, y: cursor, size, font, color });
    cursor -= size * 1.45;
  }
  return cursor;
}

export async function docxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const xmlFile = zip.file('word/document.xml');
  if (!xmlFile) throw new Error('This does not look like a .docx file.');
  const xml = await xmlFile.async('text');
  const dom = new DOMParser().parseFromString(xml, 'application/xml');
  const paragraphs = Array.from(dom.getElementsByTagName('w:p')).map((p) => {
    const text = Array.from(p.getElementsByTagName('w:t'))
      .map((t) => t.textContent ?? '')
      .join('');
    const style = p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') ?? '';
    const bold = p.getElementsByTagName('w:b').length > 0;
    const isHeading = /heading|title/i.test(style);
    return { text: text.trim(), bold: bold || isHeading, heading: isHeading };
  });

  const { doc, font, bold, width, height } = await newLayoutDoc();
  const margin = 56;
  let page = doc.addPage([width, height]);
  let y = height - margin;

  for (const paragraph of paragraphs) {
    if (!paragraph.text) {
      y -= 8;
      continue;
    }
    const size = paragraph.heading ? 15 : 10.5;
    const useFont = paragraph.heading ? bold : font;
    const lineCount = wrapWidth(paragraph.text, useFont, size, width - margin * 2).length;
    const needed = lineCount * size * 1.45 + 8;
    if (y - needed < margin) {
      page = doc.addPage([width, height]);
      y = height - margin;
    }
    y = drawParagraph(page, paragraph.text, useFont, size, margin, y, width - margin * 2);
    y -= 6;
  }
  if (doc.getPageCount() === 0) doc.addPage([width, height]);
  return doc.save();
}

export async function xlsxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(bytes, { type: 'array' });
  const { doc, font, bold, width, height } = await newLayoutDoc(true);
  const margin = 40;
  const rowHeight = 16;
  const cellPadding = 4;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' }) as (string | number)[][];
    const cols = Math.max(1, ...rows.map((r) => r.length));
    const colWidth = Math.max(60, (width - margin * 2) / Math.min(cols, 12));
    let page = doc.addPage([width, height]);
    page.drawText(safeText(sheetName), { x: margin, y: height - 34, size: 12, font: bold });
    let y = height - 58;
    page.drawLine({ start: { x: margin, y: y + 10 }, end: { x: width - margin, y: y + 10 }, thickness: 0.7, color: rgb(0.8, 0.84, 0.9) });
    for (const row of rows.slice(0, 3000)) {
      if (y - rowHeight < margin) {
        page = doc.addPage([width, height]);
        y = height - 48;
      }
      let x = margin;
      for (let c = 0; c < Math.min(row.length, 12); c++) {
        const value = safeText(String(row[c] ?? ''));
        const clipped = value.length > 40 ? `${value.slice(0, 39)}…` : value;
        page.drawText(clipped, { x: x + cellPadding, y: y, size: 8, font });
        x += colWidth;
      }
      y -= rowHeight;
    }
    if (rows.length > 3000) {
      page.drawText('(Sheet truncated at 3000 rows.)', { x: margin, y: y - 16, size: 8, font });
    }
  }
  if (doc.getPageCount() === 0) doc.addPage([width, height]);
  return doc.save();
}

interface SlideShape {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}

export async function pptxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const slideFiles = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => {
      const na = Number(a.match(/(\d+)/)?.[1] ?? 0);
      const nb = Number(b.match(/(\d+)/)?.[1] ?? 0);
      return na - nb;
    });
  if (!slideFiles.length) throw new Error('This does not look like a .pptx file.');

  let slideW = 12192000;
  let slideH = 6858000;
  const presFile = zip.file('ppt/presentation.xml');
  if (presFile) {
    const pres = new DOMParser().parseFromString(await presFile.async('text'), 'application/xml');
    const size = pres.getElementsByTagName('p:sldSz')[0];
    if (size) {
      slideW = Number(size.getAttribute('cx') ?? slideW) || slideW;
      slideH = Number(size.getAttribute('cy') ?? slideH) || slideH;
    }
  }
  const width = A4.height;
  const height = A4.height * (slideH / slideW);
  const { doc, font, bold } = await newLayoutDoc();
  const margin = 28;

  for (const name of slideFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const dom = new DOMParser().parseFromString(await file.async('text'), 'application/xml');
    const page = doc.addPage([width, height]);
    const shapes: SlideShape[] = [];
    for (const sp of Array.from(dom.getElementsByTagName('p:sp'))) {
      const off = sp.getElementsByTagName('a:off')[0];
      const ext = sp.getElementsByTagName('a:ext')[0];
      if (!off || !ext) continue;
      const text = Array.from(sp.getElementsByTagName('a:t'))
        .map((t) => t.textContent ?? '')
        .join(' ')
        .trim();
      if (!text) continue;
      shapes.push({
        x: Number(off.getAttribute('x') ?? 0) / 914400,
        y: Number(off.getAttribute('y') ?? 0) / 914400,
        w: Number(ext.getAttribute('cx') ?? 0) / 914400,
        h: Number(ext.getAttribute('cy') ?? 0) / 914400,
        text,
      });
    }
    // PowerPoint tables live in p:graphicFrame/a:tbl, not p:sp, so collect
    // them separately and lay each row out as a readable text line.
    for (const frame of Array.from(dom.getElementsByTagName('p:graphicFrame'))) {
      const table = frame.getElementsByTagName('a:tbl')[0];
      const off = frame.getElementsByTagName('a:off')[0];
      const ext = frame.getElementsByTagName('a:ext')[0];
      if (!table || !off || !ext) continue;
      const rows = Array.from(table.getElementsByTagName('a:tr'))
        .map((tr) =>
          Array.from(tr.getElementsByTagName('a:tc'))
            .map((tc) =>
              Array.from(tc.getElementsByTagName('a:t'))
                .map((t) => t.textContent ?? '')
                .join(' ')
                .trim(),
            )
            .filter(Boolean)
            .join(' | '),
        )
        .filter(Boolean);
      if (!rows.length) continue;
      shapes.push({
        x: Number(off.getAttribute('x') ?? 0) / 914400,
        y: Number(off.getAttribute('y') ?? 0) / 914400,
        w: Number(ext.getAttribute('cx') ?? 0) / 914400,
        h: Number(ext.getAttribute('cy') ?? 0) / 914400,
        text: rows.join('\n'),
      });
    }
    shapes.sort((a, b) => a.y - b.y || a.x - b.x);
    const scaleX = width / (slideW / 914400);
    const scaleY = height / (slideH / 914400);
    for (const shape of shapes) {
      const isTitle = shape.y < 0.9;
      const isTable = shape.text.includes('\n');
      const size = isTitle ? 20 : isTable ? 10 : 12;
      const useFont = isTitle ? bold : font;
      const maxWidth = Math.max(40, shape.w * scaleX - margin);
      let y = height - shape.y * scaleY - size;
      for (const row of shape.text.split(/\r?\n/)) {
        for (const line of wrapWidth(row, useFont, size, maxWidth)) {
          if (y < 14) break;
          page.drawText(line, { x: margin + shape.x * scaleX, y, size, font: useFont });
          y -= size * 1.35;
        }
      }
    }
    page.drawText(`${slideFiles.indexOf(name) + 1}`, {
      x: width - 30,
      y: 12,
      size: 8,
      font,
      color: rgb(0.6, 0.63, 0.7),
    });
  }
  return doc.save();
}

export async function convertOfficeToPdf(extension: string, bytes: Uint8Array): Promise<Uint8Array> {
  if (extension === 'docx' || extension === 'doc') return docxToPdf(bytes);
  if (extension === 'xlsx' || extension === 'xls' || extension === 'csv') {
    if (extension === 'csv') {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(bytes, { type: 'array' });
      const out = await xlsxToPdf(new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer));
      return out;
    }
    return xlsxToPdf(bytes);
  }
  if (extension === 'pptx') return pptxToPdf(bytes);
  throw new Error('Supported inputs: .docx, .xlsx, .csv and .pptx.');
}

export async function convertPdfToOffice(
  kind: 'docx' | 'xlsx' | 'pptx',
  bytes: Uint8Array,
  ocrPages?: string[],
): Promise<Uint8Array> {
  const doc = await openPdf(bytes);
  try {
    if (kind === 'docx') return await pdfToDocx(doc, ocrPages);
    if (kind === 'xlsx') return await pdfToXlsx(doc, ocrPages);
    return await pdfToPptx(doc);
  } finally {
    doc.destroy();
  }
}
