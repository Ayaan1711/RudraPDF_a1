import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream } from 'pdf-lib';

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

export interface RedactionCleanup {
  removed: string[];
  prunedObjects: number;
}

/**
 * Delete everything an exported PDF can use to repeat text covered by a
 * redaction box.
 *
 * Rasterising a page drops its text layer, but a PDF can carry the same text in
 * places the page image never shows: bookmarks, embedded files and named
 * destinations, optional-content (hidden layers), XMP, tag structure, page
 * labels, annotations and the objects those references leave behind. This walks
 * the document and removes all of those, so a redacted export contains only what
 * the reader can see.
 */
export function stripRedactionTraces(doc: PDFDocument): RedactionCleanup {
  const removed: string[] = [];

  for (const name of DOCUMENT_TRACES) {
    const key = PDFName.of(name);
    if (doc.catalog.has(key)) {
      doc.catalog.delete(key);
      removed.push(name);
    }
  }

  const info = doc.context.lookupMaybe(doc.context.trailerInfo.Info, PDFDict);
  if (info) {
    for (const key of [...info.keys()]) info.delete(key);
    removed.push('Info');
  }

  for (const page of doc.getPages()) {
    for (const name of PAGE_TRACES) {
      const key = PDFName.of(name);
      if (page.node.has(key)) {
        page.node.delete(key);
        removed.push(`page:${name}`);
      }
    }
  }

  // Deleting a reference does not delete the object it points at: pdf-lib writes
  // every indirect object it still holds, so orphaned XMP, outline items, attached
  // files and page annots would still appear in the file. Collapse everything that
  // the catalogue can still reach onto a single root set, then drop the rest.
  const ctx = doc.context;
  const reachable = new Set<string>();

  const walk = (value: Parameters<typeof PDFArray.prototype.push>[0] | unknown) => {
    if (value instanceof PDFRef) {
      const key = value.toString();
      if (reachable.has(key)) return;
      reachable.add(key);
      walk(ctx.lookup(value));
    } else if (value instanceof PDFDict) {
      for (const [, entry] of value.entries()) {
        walk(entry);
      }
    } else if (value instanceof PDFArray) {
      for (const entry of value.asArray()) {
        walk(entry);
      }
    } else if (value instanceof PDFStream) {
      walk(value.dict);
    }
  };

  walk(ctx.trailerInfo.Root);
  walk(ctx.trailerInfo.Info);

  let pruned = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) {
      if (ctx.delete(ref)) pruned++;
    }
  }

  return { removed, prunedObjects: pruned };
}
