import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { Annot, DocMetadata, ExportSettings } from '../../src/lib/types';
import type { HarnessApi } from './harness';

const annot: Annot = {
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
};

const zeroMeta: DocMetadata = {
  title: '',
  author: '',
  subject: '',
  keywords: '',
  creator: '',
  producer: '',
};

const settings: ExportSettings = {
  fileName: 'p.pdf',
  applyRedactions: true,
  pageNumbers: false,
  flattenForms: false,
  watermarkEnabled: false,
  watermarkText: '',
  watermarkOpacity: 0.2,
};

// `exportPdf` burns the box into the page image and verifies the pixels it
// saved. Both need a 2D canvas, so this runs the app's own module in a real
// browser (see harness.ts).
test('redaction box pixels are black in the exported PDF', async ({ page }) => {
  const source = readFileSync(new URL('../corpus/rotated.pdf', import.meta.url)).toString(
    'base64',
  );

  await page.goto('/tests/browser/harness.html');
  await page.waitForFunction(() => Boolean((window as unknown as { rudra?: HarnessApi }).rudra));

  const outcome = await page.evaluate(
    async (input: { source: string; annot: Annot; meta: DocMetadata; settings: ExportSettings }) => {
      const { exportPdf } = (window as unknown as { rudra: HarnessApi }).rudra;

      const binary = atob(input.source);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

      const result = await exportPdf(bytes, [input.annot], input.meta, {}, input.settings, {
        verifyRedactions: true,
      });
      return { redactedPages: result.redactedPages, verification: result.verification };
    },
    { source, annot, meta: zeroMeta, settings },
  );

  expect(outcome.redactedPages).toBe(1);
  expect(outcome.verification).toBeTruthy();
  const report = outcome.verification!;
  // `unavailable` would mean no pixels were sampled and this test proved nothing.
  expect(report.pixelCheck).toBe('passed');
  expect(report.boxesChecked).toBe(1);
  expect(report.selectableTextPages).toEqual([]);
  expect(report.problems).toEqual([]);
  expect(report.ok).toBe(true);
});
