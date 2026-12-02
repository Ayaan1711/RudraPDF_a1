import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { DisplayMap } from './pdf';
import { sanitizeText } from './export';

export type NewFieldType = 'text' | 'checkbox' | 'dropdown' | 'radio';

export interface NewFieldSpec {
  type: NewFieldType;
  name: string;
  options: string[];
  label: string;
}

export interface DisplayBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function displayBoxToPdf(map: DisplayMap, box: DisplayBox) {
  const p1 = map.toPdf(box.x, box.y);
  const p2 = map.toPdf(box.x + box.w, box.y + box.h);
  const x = Math.min(p1.x, p2.x);
  const y = Math.min(p1.y, p2.y);
  return {
    x,
    y,
    width: Math.max(4, Math.abs(p2.x - p1.x)),
    height: Math.max(4, Math.abs(p2.y - p1.y)),
  };
}

/**
 * Add a real AcroForm field to the document at a visual position.
 * Because the field is written into the PDF itself, it survives export,
 * other viewers, and flattening.
 */
export async function addFormField(
  bytes: Uint8Array,
  pageIndex: number,
  map: DisplayMap,
  box: DisplayBox,
  spec: NewFieldSpec,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const page = pages[pageIndex];
  if (!page) throw new Error('That page no longer exists.');
  const form = doc.getForm();
  const rect = displayBoxToPdf(map, box);
  const name = spec.name.trim() || `${spec.type}_${Date.now().toString(36)}`;
  if (form.getFields().some((f) => f.getName() === name)) {
    throw new Error(`A field named "${name}" already exists.`);
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const label = sanitizeText(spec.label.trim() || name);
  const labelY = Math.min(page.getHeight() - 10, rect.y + rect.height + 3);
  page.drawText(label, {
    x: rect.x,
    y: labelY,
    size: 7.5,
    font,
    color: rgb(0.35, 0.4, 0.48),
  });

  const common = {
    borderWidth: 1,
    borderColor: rgb(0.45, 0.56, 0.95),
    backgroundColor: rgb(0.98, 0.985, 1),
    textColor: rgb(0.09, 0.11, 0.16),
  };

  if (spec.type === 'text') {
    const field = form.createTextField(name);
    field.addToPage(page, { ...rect, ...common });
  } else if (spec.type === 'checkbox') {
    const field = form.createCheckBox(name);
    const size = Math.max(10, Math.min(rect.width, rect.height));
    field.addToPage(page, { x: rect.x, y: rect.y, width: size, height: size, ...common });
  } else if (spec.type === 'dropdown') {
    const field = form.createDropdown(name);
    const options = spec.options.filter(Boolean);
    if (options.length) field.addOptions(options);
    field.addToPage(page, { ...rect, ...common });
  } else {
    const field = form.createRadioGroup(name);
    const options = spec.options.filter(Boolean);
    const items = options.length ? options : ['Option 1', 'Option 2'];
    const gap = 18;
    items.forEach((option, index) => {
      field.addOptionToPage(option, page, {
        x: rect.x + index * gap,
        y: rect.y,
        width: 12,
        height: 12,
        ...common,
      });
    });
  }
  return doc.save();
}
