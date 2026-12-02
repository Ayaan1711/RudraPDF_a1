# RudraPDF

**A completely free PDF editor, converter, signer and toolkit — for the web and the desktop.**

No subscription. No watermark. No account. No uploads. No file-size paywall.

RudraPDF runs entirely in the browser (or inside its Electron desktop shell). Your documents are read,
edited and written on your own machine; nothing is sent to a server unless you explicitly use the optional
AI assistant with your own provider key.

![RudraPDF](public/rudra.svg)

## What you can do

### Edit and mark up
- Select, move, resize and delete mark-ups.
- Text boxes with Helvetica, Times or Courier, bold and italic.
- Sticky notes and a comments sidebar.
- Highlights, rectangles, ellipses, filled shapes, lines and arrows.
- Freehand ink with adjustable width, colour and opacity.
- Insert images (PNG/JPEG/WebP/GIF).
- Draw a signature on a pad and place it as a transparent mark-up.
- Undo / redo across editing and page operations.
- Real redaction boxes, with **rasterise-on-export** so covered content is removed rather than hidden.
  A redacted export also drops metadata, XMP, bookmarks, attachments, hidden layers and existing
  annotations, so the covered text cannot be recovered from elsewhere in the file.
- Search the text layer and jump to any page. Scanned pages can be recognised with the bundled offline OCR (English).
- Fill existing AcroForm text fields, checkboxes, dropdowns, radio groups and option lists.
- Edit title, author, subject and keywords.

### Pages
- Drag thumbnails to reorder.
- Rotate, duplicate and delete pages.
- Insert a blank page, extract the current page, or open a subset.
- Merge several PDFs into the current document.
- Split by page ranges, split into one file per range, or split at the current page.

### Export
- Flatten every mark-up into the PDF.
- Optional page numbers.
- Optional diagonal watermark with adjustable opacity.
- Flatten form fields.
- **Print** the document with mark-ups from the browser's print dialog (Ctrl/Cmd+P).
- Metadata written into the document.
- **Never** adds a watermark, trial badge, "created with" footer or protected-data banner.

### Convert (offline)
- PDF → Word (`.docx`), Excel (`.xlsx`) and PowerPoint (`.pptx`). Text is grouped into lines and
  table-like rows instead of one cell per fragment.
- Word (`.docx`), Excel (`.xlsx`), CSV and PowerPoint (`.pptx`) → PDF, including PowerPoint table rows.
- Office files open straight back into the editor after conversion. Latin text and punctuation are
  preserved; scripts outside the standard PDF font set are replaced with `?` rather than failing.

### Compress
- **Lossless** re-pack for modest savings without touching the content, forms or text layer.
- **Strong** rasterisation with quality, DPI and optional grayscale. Rasterising is used only when it
  reduces the file by at least 10% compared with the best non-rasterised output; otherwise the lossless
  copy (or the original) is returned so compression never bloats a PDF.

### Security
- Encrypt a copy with **AES-256** and choose printing, copying, editing and commenting permissions.
- Unlock a document when you know its password: removes encryption and permission restrictions and
  produces a clean, unrestricted copy.
- SHA-256 fingerprint for protected shares.
- No password cracking is included. Unlocking requires the real password.

### Sign and share
- Draw and place signatures as mark-ups.
- Build a **signing package**: a ZIP containing the PDF with real signature, date and initials fields,
  written instructions and a request manifest.
- Open a pre-filled email draft, or send the ZIP yourself.
- Create an AES-256 protected copy and copy a ready-to-send message with the password and fingerprint.
- Use the Web Share API where the browser supports file sharing.

### Create fillable PDFs
- Add real AcroForm text fields, checkboxes, dropdowns and radio groups by clicking on the page.
- Fields work in Adobe Acrobat, Preview, Chrome and other standard readers.

### AI (opt-in, per request)
- **On-device summary**: extractive summarisation with sentence scoring. Works offline, no key.
- **AI summary / questions**: bring your own OpenAI-compatible endpoint, model and API key.
  The key is stored only in your browser's localStorage; extracted text is sent directly to your provider
  and only when you press the button. Nothing goes through RudraPDF.

## Privacy

- No analytics, no telemetry, no remote logging.
- Files are processed with `pdf.js`, `pdf-lib` and `@cantoo/pdf-lib` in the page.
- The AI feature is the only network call and is entirely optional.

## Run it

```bash
npm install
npm run dev          # http://localhost:3000
```

Build the static web app:

```bash
npm run build        # outputs dist/
npm run preview
```

Desktop app (Electron):

```bash
npm run desktop      # builds and launches the desktop shell
npm run dist         # packaged installers in release/
```

The Electron build targets Windows (NSIS + portable), macOS (DMG) and Linux (AppImage + DEB).
The desktop app adds native Open/Save dialogs and a File menu; the web app uses downloads and file pickers.

If you use the bundled Bun runtime during development:

```bash
bun install
bun x vite
```

## Project layout

```
src/
  App.tsx                 editor shell, history, page operations, export wiring
  components/
    PageView.tsx          pdf.js canvas + annotation overlay
    Toolbar.tsx           annotation tools and style controls
    SidePanel.tsx         pages, forms, comments, search, AI
    RightPanel.tsx        mark-up properties, metadata, security
    ToolkitDialog.tsx     merge/split, convert, compress, password, form builder, sign & share
    ExportDialog.tsx      export options
    SignatureDialog.tsx   signature pad
  lib/
    pdf.ts                pdf.js loading, rendering, search, page ops, coordinate mapping
    export.ts             annotation flattening, watermark, page numbers, redaction rasterisation
    security.ts           AES-256 protect, password unlock, fingerprint
    convert.ts            PDF ↔ Office conversions
    compress.ts           lossless and raster compression
    ai.ts                 on-device summary + optional provider call
    formBuilder.ts        create AcroForm fields
    sign.ts               signing packages and email drafts
    sample.ts             generated welcome document
electron/
  main.cjs, preload.cjs   desktop shell and native dialogs
```

## Known limits (honest ones)

- **Office fidelity.** PDF → Word/Excel/PowerPoint is content-first. It preserves text, basic styles,
  sheet cells and slide text, not pixel-perfect layout, fonts, embedded images or complex shapes.
  Office → PDF parses `.docx`/`.pptx` with JSZip and renders text, headings, slide text and table rows;
  images and advanced effects are not reproduced. Characters outside WinAnsi (for example CJK or emoji)
  become `?`; Latin text, accents and smart punctuation are kept.
- **Scanned PDFs.** Run OCR from the Search panel first (English, on-device). OCR text then feeds search,
  on-device summaries and PDF → Word/Excel; poor scans can misread characters. Other languages are not bundled.
- **Fonts.** Mark-up text uses the standard PDF font set (WinAnsi) whenever it can. Lines with other
  scripts or emoji are drawn as a high-resolution image on export: they appear exactly as typed, but
  that text is not selectable. Nothing is downloaded - the system fonts the editor already used are
  rendered straight onto the page.
- **E-signature requests are local.** Building and downloading a signing package is free and offline.
  Hosted, tracked e-signatures require a server or a third-party provider and are therefore not included.
  "Secure share" produces a password-protected file plus a message; it does not host a link.
- **Unlocking.** Only works with the correct password. Documents using unsupported encryption schemes
  may fail.
- **Encrypted editing.** When you unlock a PDF, RudraPDF edits a decrypted copy. The original file on disk
  is never changed.
- **Desktop packaging.** `npm install` downloads the Electron runtime; if that is blocked, the web app
  still builds and runs.

## Why it is free

RudraPDF is MIT licensed. There is no paid tier, no locked feature and no branding in your output.
If you redistribute it, keep the licence notice.

## Ethics

Only unlock or modify documents you own or are authorised to edit. The unlock tool exists for your own
password-protected files and for permission-restricted documents you are entitled to use. It does not
defeat encryption without the password.

Made for people who just want to edit their own PDFs.
