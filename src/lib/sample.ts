import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';

const INK = rgb(0.09, 0.11, 0.16);
const MUTED = rgb(0.36, 0.4, 0.47);
const ACCENT = rgb(0.32, 0.42, 0.95);
const VIOLET = rgb(0.55, 0.36, 0.96);
const LINE = rgb(0.85, 0.88, 0.92);

const A4 = { width: 595.28, height: 841.89 };

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  mono: PDFFont;
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function paragraph(
  page: PDFPage,
  text: string,
  font: PDFFont,
  size: number,
  x: number,
  y: number,
  maxWidth: number,
  leading = 1.5,
): number {
  let cursor = y;
  for (const line of wrap(text, font, size, maxWidth)) {
    page.drawText(line, { x, y: cursor, size, font, color: MUTED });
    cursor -= size * leading;
  }
  return cursor;
}

function heading(page: PDFPage, fonts: Fonts, text: string, x: number, y: number, size = 22) {
  page.drawText(text, { x, y, size, font: fonts.bold, color: INK });
}

export async function createSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Welcome to RudraPDF');
  doc.setAuthor('RudraPDF');
  doc.setSubject('A free PDF editor with no subscription and no watermark');
  doc.setCreator('RudraPDF');
  doc.setProducer('RudraPDF (free & open)');

  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    mono: await doc.embedFont(StandardFonts.Courier),
  };

  const margin = 56;
  const contentWidth = A4.width - margin * 2;

  /* ------------------------------- page 1 ------------------------------- */
  {
    const page = doc.addPage([A4.width, A4.height]);
    page.drawRectangle({
      x: 0,
      y: A4.height - 190,
      width: A4.width,
      height: 190,
      color: rgb(0.055, 0.08, 0.13),
    });
    page.drawRectangle({
      x: margin,
      y: A4.height - 78,
      width: 34,
      height: 38,
      color: ACCENT,
      borderColor: VIOLET,
      borderWidth: 0,
    });
    page.drawText('R', { x: margin + 9, y: A4.height - 68, size: 24, font: fonts.bold, color: rgb(1, 1, 1) });
    page.drawText('RudraPDF', {
      x: margin + 48,
      y: A4.height - 66,
      size: 26,
      font: fonts.bold,
      color: rgb(1, 1, 1),
    });
    page.drawText('The free PDF editor that stays out of your way.', {
      x: margin,
      y: A4.height - 118,
      size: 16,
      font: fonts.regular,
      color: rgb(0.78, 0.84, 0.94),
    });
    page.drawText('No subscription  ·  No watermark  ·  No upload  ·  Works offline', {
      x: margin,
      y: A4.height - 146,
      size: 10.5,
      font: fonts.regular,
      color: rgb(0.55, 0.68, 0.92),
    });

    let y = A4.height - 236;
    heading(page, fonts, 'Your document, your machine.', margin, y, 18);
    y -= 22;
    y = paragraph(
      page,
      'Everything in this editor runs inside your browser or desktop app. Files are never uploaded to a server, accounts are never required, and exported documents carry no watermark, trial badge or "created with" footer.',
      fonts.regular,
      11,
      margin,
      y,
      contentWidth,
    );
    y -= 14;

    heading(page, fonts, 'Things worth trying', margin, y, 13);
    y -= 18;

    const items: [string, string][] = [
      ['Mark up', 'Highlight text, draw with ink, add text boxes, shapes, arrows and sticky notes.'],
      ['Reorder', 'Drag thumbnails, rotate, duplicate, delete, merge files or insert a blank page.'],
      ['Fill forms', 'Existing AcroForm fields are detected and listed in the Forms panel.'],
      ['Redact', 'Draw redaction boxes, then export with rasterisation to truly remove content.'],
      ['Sign', 'Draw a signature or drop in a scanned one, then size it exactly where you need it.'],
      ['Export clean', 'Choose page numbers, a custom watermark, metadata and flattened form fields.'],
    ];

    for (const [title, body] of items) {
      page.drawCircle({ x: margin + 5, y: y + 4, size: 3, color: ACCENT });
      page.drawText(title, { x: margin + 16, y: y - 2, size: 11, font: fonts.bold, color: INK });
      const titleWidth = fonts.bold.widthOfTextAtSize(title, 11);
      const lines = wrap(body, fonts.regular, 10.5, contentWidth - titleWidth - 34);
      if (lines.length === 1) {
        page.drawText(lines[0], {
          x: margin + 16 + titleWidth + 8,
          y: y - 2,
          size: 10.5,
          font: fonts.regular,
          color: MUTED,
        });
        y -= 22;
      } else {
        page.drawText(lines[0], {
          x: margin + 16,
          y: y - 16,
          size: 10.5,
          font: fonts.regular,
          color: MUTED,
        });
        let ly = y - 16;
        for (const line of lines.slice(1)) {
          ly -= 14;
          page.drawText(line, { x: margin + 16, y: ly, size: 10.5, font: fonts.regular, color: MUTED });
        }
        y = ly - 12;
      }
    }

    page.drawLine({
      start: { x: margin, y: 96 },
      end: { x: A4.width - margin, y: 96 },
      thickness: 1,
      color: LINE,
    });
    page.drawText('RudraPDF — free forever. Built with pdf.js and pdf-lib.', {
      x: margin,
      y: 76,
      size: 9,
      font: fonts.regular,
      color: MUTED,
    });
  }

  /* ------------------------------- page 2 ------------------------------- */
  {
    const page = doc.addPage([A4.width, A4.height]);
    heading(page, fonts, 'A quick tour', margin, A4.height - 82, 24);
    page.drawText('Four panels, no clutter, nothing hidden behind a paywall.', {
      x: margin,
      y: A4.height - 106,
      size: 11.5,
      font: fonts.italic,
      color: MUTED,
    });

    const cards: [string, string, string][] = [
      ['1  Tools', 'The ribbon holds every markup tool. Select one, then draw on the page. Pick a colour, opacity, stroke width and font before or after drawing.', 'V selects, H pans'],
      ['2  Pages', 'The left rail lists page thumbnails. Drag to reorder, rotate or delete a page, duplicate it, or merge another PDF into this one.', 'Drag a thumbnail'],
      ['3  Forms', 'When a PDF contains form fields they appear as normal inputs. Values are written into the real AcroForm on export.', 'Try page 4'],
      ['4  Properties', 'The right panel edits the selected mark-up: colour, opacity, stroke, font, size, and the text itself.', 'Click any mark-up'],
    ];

    let y = A4.height - 152;
    for (const [title, body, hint] of cards) {
      page.drawRectangle({
        x: margin,
        y: y - 88,
        width: contentWidth,
        height: 78,
        borderColor: LINE,
        borderWidth: 1,
        color: rgb(0.985, 0.99, 1),
      });
      page.drawRectangle({ x: margin, y: y - 88, width: 3, height: 78, color: ACCENT });
      page.drawText(title, { x: margin + 16, y: y - 24, size: 12, font: fonts.bold, color: INK });
      const lines = wrap(body, fonts.regular, 10, contentWidth - 160);
      let ly = y - 42;
      for (const line of lines.slice(0, 3)) {
        page.drawText(line, { x: margin + 16, y: ly, size: 10, font: fonts.regular, color: MUTED });
        ly -= 13;
      }
      page.drawText(hint, {
        x: A4.width - margin - 18 - fonts.regular.widthOfTextAtSize(hint, 9),
        y: y - 24,
        size: 9,
        font: fonts.regular,
        color: ACCENT,
      });
      y -= 98;
    }

    page.drawText('Tip: nothing is saved until you export, so experimenting is free.', {
      x: margin,
      y: 88,
      size: 10,
      font: fonts.italic,
      color: MUTED,
    });
  }

  /* ------------------------------- page 3 ------------------------------- */
  {
    const page = doc.addPage([A4.width, A4.height]);
    heading(page, fonts, 'Hands-on checklist', margin, A4.height - 82, 24);
    page.drawText('Try highlighting the sentence below, then add a sticky note.', {
      x: margin,
      y: A4.height - 106,
      size: 11.5,
      font: fonts.regular,
      color: MUTED,
    });

    page.drawRectangle({
      x: margin,
      y: A4.height - 220,
      width: contentWidth,
      height: 82,
      color: rgb(0.96, 0.97, 1),
    });
    const quote =
      'A PDF editor should not rent you your own documents. RudraPDF is free for everyone, ships no watermark, and never asks for an account.';
    let qy = A4.height - 158;
    for (const line of wrap(quote, fonts.italic, 12.5, contentWidth - 32)) {
      page.drawText(line, { x: margin + 16, y: qy, size: 12.5, font: fonts.italic, color: INK });
      qy -= 19;
    }

    let y = A4.height - 260;
    const checklist = [
      'Highlight this line with the highlighter tool.',
      'Strike through a mistake using a thin line or rectangle.',
      'Sign the declaration at the bottom of this page.',
      'Cover a line with a redaction box, then export with redactions applied.',
      'Add page numbers in the export dialog.',
      'Set a diagonal watermark in the export dialog.',
    ];
    for (const item of checklist) {
      page.drawRectangle({
        x: margin,
        y: y - 3,
        width: 9,
        height: 9,
        borderColor: ACCENT,
        borderWidth: 1,
        color: rgb(1, 1, 1),
      });
      page.drawText(item, { x: margin + 18, y: y - 2, size: 11, font: fonts.regular, color: INK });
      y -= 25;
    }

    y -= 24;
    page.drawLine({ start: { x: margin, y }, end: { x: margin + 220, y }, thickness: 1, color: INK });
    page.drawText('Signature', { x: margin, y: y - 14, size: 9.5, font: fonts.regular, color: MUTED });
    page.drawLine({
      start: { x: A4.width - margin - 160, y },
      end: { x: A4.width - margin, y },
      thickness: 1,
      color: INK,
    });
    page.drawText('Date', {
      x: A4.width - margin - 160,
      y: y - 14,
      size: 9.5,
      font: fonts.regular,
      color: MUTED,
    });

    page.drawText('HIGHLIGHT ME  ·  REDACT ME  ·  SIGN ME', {
      x: margin,
      y: 120,
      size: 13,
      font: fonts.mono,
      color: rgb(0.55, 0.58, 0.65),
    });
  }

  /* ------------------------------- page 4 ------------------------------- */
  {
    const page = doc.addPage([A4.width, A4.height]);
    heading(page, fonts, 'A form you can actually fill', margin, A4.height - 82, 22);
    page.drawText(
      'These are real PDF form fields. Fill them here, then export with or without flattening.',
      { x: margin, y: A4.height - 106, size: 11, font: fonts.regular, color: MUTED },
    );

    const form = doc.getForm();
    const fieldWidth = contentWidth - 8;

    const label = (text: string, y: number) =>
      page.drawText(text, { x: margin, y, size: 9.5, font: fonts.bold, color: MUTED });

    label('FULL NAME', A4.height - 150);
    const nameField = form.createTextField('demo.fullName');
    nameField.addToPage(page, {
      x: margin,
      y: A4.height - 186,
      width: fieldWidth,
      height: 26,
      borderWidth: 1,
      borderColor: LINE,
      backgroundColor: rgb(0.985, 0.99, 1),
    });

    label('EMAIL ADDRESS', A4.height - 218);
    const emailField = form.createTextField('demo.email');
    emailField.addToPage(page, {
      x: margin,
      y: A4.height - 254,
      width: fieldWidth,
      height: 26,
      borderWidth: 1,
      borderColor: LINE,
      backgroundColor: rgb(0.985, 0.99, 1),
    });

    label('HOW DO YOU PLAN TO USE RUDRAPDF?', A4.height - 286);
    const notesField = form.createTextField('demo.notes');
    notesField.enableMultiline();
    notesField.addToPage(page, {
      x: margin,
      y: A4.height - 356,
      width: fieldWidth,
      height: 62,
      borderWidth: 1,
      borderColor: LINE,
      backgroundColor: rgb(0.985, 0.99, 1),
    });

    label('COUNTRY', A4.height - 388);
    const country = form.createDropdown('demo.country');
    country.addOptions(['India', 'United States', 'United Kingdom', 'Germany', 'Japan', 'Australia', 'Brazil', 'Other']);
    country.addToPage(page, {
      x: margin,
      y: A4.height - 424,
      width: 200,
      height: 24,
      borderWidth: 1,
      borderColor: LINE,
      backgroundColor: rgb(0.985, 0.99, 1),
    });

    const check = form.createCheckBox('demo.updates');
    check.addToPage(page, {
      x: margin,
      y: A4.height - 460,
      width: 14,
      height: 14,
      borderWidth: 1,
      borderColor: ACCENT,
      backgroundColor: rgb(1, 1, 1),
    });
    page.drawText('Keep me posted about new releases (there is no mailing list yet).', {
      x: margin + 24,
      y: A4.height - 456,
      size: 10,
      font: fonts.regular,
      color: MUTED,
    });

    page.drawRectangle({
      x: margin,
      y: 110,
      width: contentWidth,
      height: 74,
      color: rgb(0.96, 0.97, 1),
    });
    page.drawText('All of this is local.', {
      x: margin + 16,
      y: 160,
      size: 12,
      font: fonts.bold,
      color: INK,
    });
    let fy = 142;
    for (const line of wrap(
      'Fields are read with pdf-lib in your browser. Nothing is transmitted anywhere. Flatten the form on export when you need a read-only final copy.',
      fonts.regular,
      9.5,
      contentWidth - 32,
    )) {
      page.drawText(line, { x: margin + 16, y: fy, size: 9.5, font: fonts.regular, color: MUTED });
      fy -= 12;
    }
  }

  return doc.save();
}
