// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { stripRedactionTraces } from '../../src/lib/redaction';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);
// Object streams would compress the dictionary values the scan looks for.
const save = (doc: PDFDocument) => doc.save({ useObjectStreams: false });

const SECRETS = [
  'SECRET TITLE',
  'SECRET AUTHOR',
  'SECRET SUBJECT',
  'SECRET KEYWORD',
  'SECRET XMP',
  'SECRET OUTLINE',
  'SECRET ATTACHMENT',
  'SECRET LAYER',
  'SECRET NOTE',
];

/**
 * A document that hides the same secrets everywhere a PDF can carry text
 * outside of the page image.
 */
async function leakyDocument(): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  doc.setTitle('SECRET TITLE');
  doc.setAuthor('SECRET AUTHOR');
  doc.setSubject('SECRET SUBJECT');
  doc.setKeywords(['SECRET KEYWORD']);
  doc.setCreator('SECRET CREATOR');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('VISIBLE CONTENT', { x: 50, y: 700, size: 12, font, color: rgb(0, 0, 0) });

  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/">SECRET XMP</x:xmpmeta>';
  doc.catalog.set(
    PDFName.of('Metadata'),
    doc.context.register(
      PDFRawStream.of(
        doc.context.obj({ Type: 'Metadata', Subtype: 'XML', Length: xmp.length }),
        encode(xmp),
      ),
    ),
  );

  const outlineRef = doc.context.nextRef();
  const outlineItemRef = doc.context.nextRef();
  doc.context.assign(
    outlineRef,
    doc.context.obj({ Type: 'Outlines', First: outlineItemRef, Last: outlineItemRef, Count: 1 }),
  );
  doc.context.assign(
    outlineItemRef,
    doc.context.obj({
      Title: PDFString.of('SECRET OUTLINE'),
      Parent: outlineRef,
      Dest: PDFArray.withContext(doc.context),
    }),
  );
  doc.catalog.set(PDFName.of('Outlines'), outlineRef);

  const fileRef = doc.context.register(
    PDFRawStream.of(
      doc.context.obj({ Type: 'EmbeddedFile', Subtype: 'text/plain', Length: 17 }),
      encode('SECRET ATTACHMENT'),
    ),
  );
  const fileSpecRef = doc.context.register(
    doc.context.obj({
      Type: 'Filespec',
      F: PDFString.of('secret.txt'),
      UF: PDFString.of('secret.txt'),
      EF: doc.context.obj({ F: fileRef }),
    }),
  );
  doc.catalog.set(
    PDFName.of('Names'),
    doc.context.register(
      doc.context.obj({
        EmbeddedFiles: doc.context.obj({
          Names: PDFArray.withContext(doc.context).push(PDFString.of('secret.txt'), fileSpecRef),
        }),
      }),
    ),
  );

  const ocgRef = doc.context.register(
    doc.context.obj({ Type: 'OCG', Name: PDFString.of('SECRET LAYER') }),
  );
  doc.catalog.set(
    PDFName.of('OCProperties'),
    doc.context.register(
      doc.context.obj({
        OCGs: PDFArray.withContext(doc.context).push(ocgRef),
        D: doc.context.obj({ OFF: PDFArray.withContext(doc.context).push(ocgRef) }),
      }),
    ),
  );

  page.node.set(
    PDFName.of('Annots'),
    doc.context.obj([
      {
        Type: 'Annot',
        Subtype: 'Text',
        Rect: [0, 0, 20, 20],
        Contents: PDFString.of('SECRET NOTE'),
      },
    ]),
  );

  return doc;
}

describe('stripRedactionTraces', () => {
  it('removes metadata, XMP, bookmarks, attachments, layers and annotations', async () => {
    const doc = await leakyDocument();
    const { removed, prunedObjects } = stripRedactionTraces(doc);
    const text = decode(await save(doc));

    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(doc.getPage(0).node.has(PDFName.of('Contents'))).toBe(true); // the page itself is untouched

    expect(doc.catalog.has(PDFName.of('Outlines'))).toBe(false);
    expect(doc.catalog.has(PDFName.of('Names'))).toBe(false);
    expect(doc.catalog.has(PDFName.of('OCProperties'))).toBe(false);
    expect(doc.catalog.has(PDFName.of('Metadata'))).toBe(false);
    expect(doc.getPage(0).node.has(PDFName.of('Annots'))).toBe(false);

    expect(removed).toEqual(
      expect.arrayContaining(['Outlines', 'Names', 'OCProperties', 'Metadata', 'Info', 'page:Annots']),
    );
    // The removed structures leave orbits behind; they must not be written.
    expect(prunedObjects).toBeGreaterThan(0);
  });

  it('leaves a rebuilt export with no trace of the source document', async () => {
    // The export rebuilds the file page by page, then strips what the rebuild
    // still carries. Reproduce that here and scan the final bytes.
    const source = await save(await leakyDocument());
    const loaded = await PDFDocument.load(source);
    const out = await PDFDocument.create();
    const [copied] = await out.copyPages(loaded, [0]);
    out.addPage(copied);

    const cleanup = stripRedactionTraces(out);
    const bytes = await save(out);
    const text = decode(bytes);

    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(cleanup.removed).toContain('page:Annots');

    // The rebuilt file still has to be a valid PDF with its page intact.
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBe(1);
    expect(reloaded.getPage(0).node.has(PDFName.of('Contents'))).toBe(true);
  });
});
