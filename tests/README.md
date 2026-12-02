# Tests and corpus

## Unit tests
Run with `npm test` (Vitest, jsdom environment). Tests live in `tests/**/*.test.ts`.

- `tests/lib/textImage.test.ts` — WinAnsi classifier used to decide whether exported text stays as selectable text or is rasterised.
- `tests/lib/geometry.test.ts` — geometry/formatting helpers.
- `tests/lib/pageGeometry.test.ts` — display ↔ PDF coordinate mapping against real fixtures, including rotated pages and a page whose MediaBox does not start at the origin.
- `tests/lib/redaction.test.ts` — redaction cleanup: metadata, XMP, bookmarks, attachments, hidden layers, annotations and the objects they leave behind are removed from a redacted export.

## Browser tests
Run with `npm run test:browser` (Playwright, Chromium). These exist because the pixel
proof needs a real 2D canvas, which the node environment does not have.

- `tests/browser/redactionPixels.spec.ts` — exports a redacted PDF through `exportPdf`
with `verifyRedactions` and requires the report it returns to have `pixelCheck: 'passed'`:
the pixels under the redaction box must actually be black, not merely reported as
"unavailable".

Playwright starts the app's Vite dev server on `127.0.0.1:5199` (see `playwright.config.ts`)
so pdf.js and its worker resolve against a real origin. Install the browser once with
`npx playwright install chromium`. The tests load `tests/browser/harness.html`, which exposes
the real `src/lib` modules to the page.

## Corpus
`tests/corpus/` holds small PDF fixtures. `pageGeometry.test.ts` reads `rotated.pdf` and
`offset-mediabox.pdf` directly, so breaking the coordinate mapping fails `npm test`.
Regenerate the whole set with:

```
node tests/generate-corpus.mjs
```

Files:

- `basic.pdf` — 3 pages of plain text.
- `forms.pdf` — a page with text, dropdown and checkbox AcroForm fields.
- `many-pages.pdf` — 20 pages (exercises virtualisation and thumbnails).
- `empty.pdf` — a single blank page.
- `rotated.pdf` — three A4 pages with /Rotate 90, 180 and 270.
- `offset-mediabox.pdf` — a 400 × 600 page whose MediaBox starts at (120, 60).
- `encrypted.pdf` — password-protected (password `secret`).

Open any of them via the editor's Open button to exercise the relevant code paths.
