import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const out = join(__dirname, 'corpus');

async function basic() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 0; i < 3; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Page ${i + 1} of 3`, { x: 50, y: 800, size: 20, font: bold, color: rgb(0.1, 0.1, 0.1) });
    page.drawText('The quick brown fox jumps over the lazy dog.', { x: 50, y: 760, size: 12, font });
    page.drawText('RudraPDF corpus document for manual regression testing.', { x: 50, y: 740, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
  }
  writeFileSync(join(out, 'basic.pdf'), await doc.save());
}

async function forms() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Form test document', { x: 50, y: 800, size: 18, font });
  const form = doc.getForm();
  const name = form.createTextField('fullName');
  name.addToPage(page, { x: 50, y: 740, width: 300, height: 24, borderWidth: 1, borderColor: rgb(0.6, 0.6, 0.6) });
  const country = form.createDropdown('country');
  country.addOptions(['India', 'Germany', 'Japan']);
  country.addToPage(page, { x: 50, y: 700, width: 200, height: 24, borderWidth: 1, borderColor: rgb(0.6, 0.6, 0.6) });
  const check = form.createCheckBox('subscribe');
  check.addToPage(page, { x: 50, y: 660, width: 16, height: 16, borderWidth: 1, borderColor: rgb(0.6, 0.6, 0.6) });
  page.drawText('Subscribe', { x: 72, y: 662, size: 11, font });
  writeFileSync(join(out, 'forms.pdf'), await doc.save());
}

async function manyPages() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 20; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Page ${i + 1} of 20`, { x: 50, y: 420, size: 24, font });
  }
  writeFileSync(join(out, 'many-pages.pdf'), await doc.save());
}

async function empty() {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  writeFileSync(join(out, 'empty.pdf'), await doc.save());
}

async function rotated() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  // /Rotate turns the page for the viewer, so display space is landscape while
  // the page's own coordinates stay portrait. Mark-up placement has to honour it.
  for (const rotation of [90, 180, 270]) {
    const page = doc.addPage([595, 842]);
    page.setRotation(degrees(rotation));
    page.drawText(`Rotated ${rotation} degrees`, {
      x: 50,
      y: 790,
      size: 18,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawText('Geometry fixture for mark-up placement.', {
      x: 50,
      y: 760,
      size: 10,
      font,
      color: rgb(0.4, 0.4, 0.4),
    });
  }
  writeFileSync(join(out, 'rotated.pdf'), await doc.save());
}

async function offsetMediaBox() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  // A MediaBox whose origin is not (0, 0). Display coordinates start at zero
  // while PDF coordinates start at the box origin, so the two must be mapped.
  const page = doc.addPage([400, 600]);
  page.setMediaBox(120, 60, 400, 600);
  page.drawText('Offset MediaBox origin (120, 60)', {
    x: 140,
    y: 620,
    size: 16,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });
  page.drawText('Page box is 400 x 600 at (120, 60).', {
    x: 140,
    y: 590,
    size: 10,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
  writeFileSync(join(out, 'offset-mediabox.pdf'), await doc.save());
}

async function markUps() {
  // A single A4 page with text and a small black outline whose bounding box we can
  // inspect after an export, so geometry regressions get caught via end-to-end tests.
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Mark-up placement fixture', { x: 50, y: 790, size: 18, font, color: rgb(0.1, 0.1, 0.1) });
  page.drawText('Expected outline: x=100, y=600, w=40, h=20.', { x: 50, y: 760, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
  page.drawRectangle({ x: 100, y: 600, width: 40, height: 20, color: rgb(0, 0, 0) });
  writeFileSync(join(out, 'markups.pdf'), await doc.save());
}

async function encrypted() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Password-protected document', { x: 50, y: 800, size: 18, font });
  // pdf-lib encryption
  const bytes = await doc.save({ userPassword: 'secret', ownerPassword: 'owner' });
  writeFileSync(join(out, 'encrypted.pdf'), bytes);
}

await basic();
await forms();
await manyPages();
await empty();
await rotated();
await offsetMediaBox();
await markUps();
await encrypted();
console.log('Corpus generated in', out);
