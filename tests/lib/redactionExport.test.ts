// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { exportPdf } from '../../src/lib/export';

const legacyWorker = new URL(
  '../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  import.meta.url,
).href;
pdfjs.GlobalWorkerOptions.workerSrc = legacyWorker;
pdfjsLib.GlobalWorkerOptions.workerSrc = legacyWorker;

// `exportPdf` renders redacted pages through a canvas, which this node
// environment does not have. The raster step is stubbed so the rest of the
// export path - annotation removal, metadata stripping, copy pages, PDF
// assembly - still runs with real corpus bytes.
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

const zeroMeta = {
  title: '',
  author: '',
  subject: '',
  keywords: '',
  creator: '',
  producer: '',
};

describe('redaction export', () => {
  it('keeps the text layer out of the file that is about to be saved', async () => {
    const result = await exportPdf(
      fixture('rotated.pdf'),
      [
        {
          id: 'r',
          page: 1,
          kind: 'redact',
          x: 50,
          y: 760,
          w: 220,
          h: 40,
          color: '#000000',
          opacity: 1,
          strokeWidth: 2,
          filled: true,
          fontSize: 14,
          fontFamily: 'Helvetica',
          bold: false,
          italic: false,
        },
      ],
      zeroMeta as never,
      {},
      { fileName: 'p.pdf', applyRedactions: true, pageNumbers: false, flattenForms: false, watermarkEnabled: false, watermarkText: '', watermarkOpacity: 0.2 },
    );
    expect(result.redactedPages).toBe(1);
    // Verification is opt-in, so print and page extraction do not render again.
    expect(result.verification).toBeUndefined();

    // Re-open the bytes the export is actually returning and measure its own
    // text layer, not the mark-up the test drew.
    const exported = await pdfjs.getDocument({ data: result.bytes, isEvalSupported: false }).promise;
    expect(exported.numPages).toBe(3);

    // The rasterised page should carry no selectable text at all.
    const page = await exported.getPage(2);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join('')
      .trim();
    expect(text).toBe('');
    exported.destroy();
  });
});

// ---------------------------------------------------------------------------
// Pixel check. The burned-in change paints black into the page image before it
// is encoded, so the exported raster itself is what should be sampled. That
// sampling needs a 2D canvas (createImageBitmap + getImageData), which this
// node environment does not provide; `verifyRedaction` reports `pixelCheck` as
// `unavailable` here rather than faking a pass. The black-box assertion is
// exercised in a browser/Canvas environment (e.g. Playwright) against the
// exported file, where `coveredRatio` can actually read pixels.
// ---------------------------------------------------------------------------