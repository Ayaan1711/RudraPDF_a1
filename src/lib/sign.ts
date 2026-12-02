import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { buildDisplayMap, openPdf } from './pdf';
import { sanitizeText } from './export';

export interface SignRequest {
  fileName: string;
  signerName: string;
  signerEmail: string;
  message: string;
  fields: { name: boolean; date: boolean; initials: boolean };
}

async function addSigningFields(bytes: Uint8Array, request: SignRequest): Promise<Uint8Array> {
  const js = await openPdf(bytes);
  const lastIndex = js.numPages - 1;
  const jsPage = await js.getPage(lastIndex + 1);
  const map = buildDisplayMap(jsPage);
  const pageSize = { width: map.width, height: map.height };
  js.destroy();

  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const page = pages[lastIndex];
  const form = doc.getForm();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const bannerHeight = 74;
  const banner = map.toPdf(0, pageSize.height - bannerHeight);
  const bannerEnd = map.toPdf(pageSize.width, pageSize.height);
  page.drawRectangle({
    x: banner.x,
    y: banner.y,
    width: Math.abs(bannerEnd.x - banner.x),
    height: Math.abs(bannerEnd.y - banner.y),
    color: rgb(0.95, 0.965, 1),
    borderColor: rgb(0.6, 0.7, 0.98),
    borderWidth: 1,
  });
  const titleAt = map.toPdf(24, pageSize.height - 28);
  page.drawText('Signature requested via RudraPDF', {
    x: titleAt.x,
    y: titleAt.y,
    size: 11,
    font: bold,
    color: rgb(0.18, 0.25, 0.55),
  });
  const line1 = map.toPdf(24, pageSize.height - 44);
  page.drawText(
    // Standard fonts cannot encode every name; degrade it rather than throw.
    sanitizeText(`For: ${request.signerName || 'Signer'} <${request.signerEmail || 'email'}>`),
    {
      x: line1.x,
      y: line1.y,
      size: 8,
      font,
      color: rgb(0.35, 0.4, 0.48),
    },
  );
  const line2 = map.toPdf(24, pageSize.height - 57);
  page.drawText('Fill the fields at the bottom, sign with the Sign tool, then return the exported PDF.', {
    x: line2.x,
    y: line2.y,
    size: 8,
    font,
    color: rgb(0.35, 0.4, 0.48),
  });

  const baseY = 96;
  const fields: { key: string; label: string; width: number; x: number; checked?: boolean }[] = [
    { key: 'signer.name', label: 'Full name', width: 190, x: 36 },
    { key: 'signer.date', label: 'Date', width: 110, x: 244 },
    { key: 'signer.initials', label: 'Initials', width: 80, x: 372 },
  ];

  for (const field of fields) {
    const labelPos = map.toPdf(field.x, pageSize.height - baseY + 18);
    page.drawText(field.label, { x: labelPos.x, y: labelPos.y, size: 7.5, font, color: rgb(0.4, 0.44, 0.52) });
    const p1 = map.toPdf(field.x, pageSize.height - baseY);
    const p2 = map.toPdf(field.x + field.width, pageSize.height - baseY + 20);
    const rect = {
      x: Math.min(p1.x, p2.x),
      y: Math.min(p1.y, p2.y),
      width: Math.abs(p2.x - p1.x),
      height: Math.abs(p2.y - p1.y),
    };
    const textField = form.createTextField(field.key);
    textField.addToPage(page, {
      ...rect,
      borderWidth: 1,
      borderColor: rgb(0.5, 0.6, 0.9),
      backgroundColor: rgb(1, 1, 1),
      textColor: rgb(0.1, 0.12, 0.18),
    });
  }

  const consentPos = map.toPdf(36, pageSize.height - 52);
  page.drawText('By signing I agree that this typed name is my electronic signature.', {
    x: consentPos.x,
    y: consentPos.y,
    size: 7,
    font,
    color: rgb(0.45, 0.48, 0.55),
  });

  return doc.save();
}

export async function buildSigningPackage(bytes: Uint8Array, request: SignRequest): Promise<Blob> {
  const prepared = await addSigningFields(bytes, request);
  const zip = new JSZip();
  const cleanName = request.fileName.replace(/\.pdf$/i, '') || 'document';
  zip.file(`${cleanName}-to-sign.pdf`, prepared);
  zip.file(
    'SIGNING-INSTRUCTIONS.txt',
    [
      'RUDRAPDF E-SIGNATURE REQUEST',
      '===========================',
      '',
      `Document: ${cleanName}.pdf`,
      `Signer:   ${request.signerName} <${request.signerEmail}>`,
      `Prepared: ${new Date().toLocaleString()}`,
      '',
      'HOW TO SIGN (free, no account, no upload)',
      '1. Open RudraPDF (rudrapdf) in any modern browser or the desktop app.',
      '2. Open the attached PDF.',
      '3. Use the form panel to type your name, date and initials,',
      '   or use Tools > Sign now to draw a signature.',
      '4. Click Export PDF. Keep the signature as a mark-up (do not flatten) if you',
      '   want the signature to remain an editable annotation.',
      '5. Return the exported PDF to the sender.',
      '',
      request.message ? `MESSAGE FROM SENDER\n${request.message}` : '',
      '',
      'This request is a local file package. Nothing was uploaded to a server.',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  zip.file(
    'request.json',
    JSON.stringify(
      {
        app: 'RudraPDF',
        version: 1,
        createdAt: new Date().toISOString(),
        document: `${cleanName}-to-sign.pdf`,
        signer: { name: request.signerName, email: request.signerEmail },
        message: request.message,
        fields: ['signer.name', 'signer.date', 'signer.initials'],
      },
      null,
      2,
    ),
  );
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export function mailtoForRequest(request: SignRequest): string {
  const subject = `Signature requested: ${request.fileName}`;
  const body = [
    `Hi ${request.signerName || 'there'},`,
    '',
    request.message || 'Please sign the attached document and return the exported PDF.',
    '',
    'The document was prepared with RudraPDF, a free PDF editor. No account is needed.',
    'Open the PDF, fill the signature fields at the bottom (or use the Sign tool), then export and reply with the file.',
    '',
    'Thank you.',
  ].join('\n');
  return `mailto:${encodeURIComponent(request.signerEmail)}?subject=${encodeURIComponent(
    subject,
  )}&body=${encodeURIComponent(body)}`;
}

export async function pageCountOf(bytes: Uint8Array): Promise<number> {
  const doc = await openPdf(bytes);
  const count = doc.numPages;
  doc.destroy();
  return count;
}

export type OfficeKind = 'docx' | 'xlsx' | 'pptx';
