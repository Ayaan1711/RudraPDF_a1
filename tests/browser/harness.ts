import { exportPdf } from '../../src/lib/export';

/**
 * The app's own export module, in a real browser.
 *
 * The redaction proof samples pixels through a 2D canvas, which the node test
 * environment does not have. Loading the real module here means the browser test
 * exercises the production sampler instead of a copy of it, and Vite resolves
 * pdf.js and its worker exactly as the editor does.
 */
export interface HarnessApi {
  exportPdf: typeof exportPdf;
}

(window as unknown as { rudra: HarnessApi }).rudra = { exportPdf };
