import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  rgb,
} from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';

/**
 * PAdES (ETSI.CAdES.detached) signatures, built from WebCrypto.
 *
 * An ordinary "drawn signature" in this app is a mark-up: it proves intent but
 * not integrity. A PAdES signature is a detached CMS (PKCS#7) signature over
 * every byte of the file except the signature itself, written as a real /Sig
 * field. Any PDF reader can then tell you whether the document changed after it
 * was signed.
 *
 * Everything below is deliberately dependency-free: DER is encoded by hand and
 * the RSA signature is made by `crypto.subtle`, so the private key never leaves
 * the machine and nothing is uploaded.
 *
 * What is produced is a baseline B-B signature: SignedData with contentType,
 * messageDigest, signingTime and signingCertificateV2 signed attributes. A
 * timestamp (B-T) needs a TSA, and long-term validation (B-LT) needs OCSP/CRL
 * responses from the certificate authority, so those are not claimed here.
 */

type Bytes = Uint8Array;

const OID_DATA = '1.2.840.113549.1.7.1';
const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_CONTENT_TYPE = '1.2.840.113549.1.9.3';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5';
const OID_SIGNING_CERT_V2 = '1.2.840.113549.1.9.16.2.47';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
const OID_RSA_SHA256 = '1.2.840.113549.1.1.11';
const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1';

/** Room reserved for the CMS blob inside /Contents. */
const SIGNATURE_BYTES = 8192;

/* -------------------------------------------------------------------------- */
/*                                    DER                                     */
/* -------------------------------------------------------------------------- */

function concat(parts: Bytes[]): Bytes {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function derLength(length: number): Bytes {
  if (length < 0x80) return Uint8Array.of(length);
  const bytes: number[] = [];
  let rest = length;
  while (rest > 0) {
    bytes.unshift(rest & 0xff);
    rest = Math.floor(rest / 256);
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function der(tag: number, content: Bytes): Bytes {
  return concat([Uint8Array.of(tag), derLength(content.length), content]);
}

const sequence = (...parts: Bytes[]): Bytes => der(0x30, concat(parts));
const setOf = (...parts: Bytes[]): Bytes => der(0x31, concat(parts));
const octetString = (value: Bytes): Bytes => der(0x04, value);
const nul = (): Bytes => Uint8Array.of(0x05, 0x00);

function integerFrom(value: number): Bytes {
  const bytes: number[] = [];
  let rest = value;
  do {
    bytes.unshift(rest & 0xff);
    rest = Math.floor(rest / 256);
  } while (rest > 0);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return der(0x02, Uint8Array.from(bytes));
}

function objectId(dotted: string): Bytes {
  const parts = dotted.split('.').map(Number);
  const out: number[] = [40 * parts[0] + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk: number[] = [part & 0x7f];
    let rest = Math.floor(part / 128);
    while (rest > 0) {
      chunk.unshift((rest & 0x7f) | 0x80);
      rest = Math.floor(rest / 128);
    }
    out.push(...chunk);
  }
  return der(0x06, Uint8Array.from(out));
}

function utcTime(date: Date): Bytes {
  const pad = (value: number) => String(value).padStart(2, '0');
  const text =
    pad(date.getUTCFullYear() % 100) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return der(0x17, new TextEncoder().encode(text));
}

function pdfDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

interface Tlv {
  tag: number;
  start: number;
  contentStart: number;
  end: number;
}

function tlvAt(bytes: Bytes, offset: number): Tlv {
  if (offset >= bytes.length) throw new Error('Malformed DER: a value is missing.');
  const tag = bytes[offset];
  let at = offset + 1;
  let length = bytes[at++];
  if (length & 0x80) {
    const count = length & 0x7f;
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[at++];
  }
  if (at + length > bytes.length) throw new Error('Malformed DER: a value is truncated.');
  return { tag, start: offset, contentStart: at, end: at + length };
}

function contentOf(bytes: Bytes, value: Tlv): Bytes {
  return bytes.slice(value.contentStart, value.end);
}

/* -------------------------------------------------------------------------- */
/*                              PEm and the cert                              */
/* -------------------------------------------------------------------------- */

function pemToDer(pem: string, labels: string[]): Bytes {
  for (const label of labels) {
    const pattern = new RegExp(`-----BEGIN ${label}-----([\\s\\S]*?)-----END ${label}-----`);
    const match = pattern.exec(pem);
    if (!match) continue;
    const base64 = match[1].replace(/\s+/g, '');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  throw new Error(`That file is not a PEM ${labels[0].toLowerCase()}.`);
}

/** PKCS#8 wrapper for a bare PKCS#1 RSA key, which WebCrypto will not import. */
function toPkcs8(keyDer: Bytes): Bytes {
  const algorithm = sequence(objectId(OID_RSA_ENCRYPTION), nul());
  return sequence(integerFrom(0), algorithm, octetString(keyDer));
}

interface CertParts {
  der: Bytes;
  issuer: Bytes;
  serial: Bytes;
  spki: Bytes;
}

function readCertificate(der: Bytes): CertParts {
  const cert = tlvAt(der, 0);
  const tbs = tlvAt(der, cert.contentStart);
  let at = tbs.contentStart;
  let field = tlvAt(der, at);
  if (field.tag === 0xa0) {
    // [0] EXPLICIT version
    at = field.end;
    field = tlvAt(der, at);
  }
  const serial = field;
  at = serial.end;
  at = tlvAt(der, at).end; // signature algorithm
  const issuer = tlvAt(der, at);
  at = issuer.end;
  at = tlvAt(der, at).end; // validity
  at = tlvAt(der, at).end; // subject
  const spki = tlvAt(der, at);
  return {
    der,
    serial: der.slice(serial.start, serial.end),
    issuer: der.slice(issuer.start, issuer.end),
    spki: der.slice(spki.start, spki.end),
  };
}

/* -------------------------------------------------------------------------- */
/*                                    CMS                                     */
/* -------------------------------------------------------------------------- */

async function sha256(data: Bytes): Promise<Bytes> {
  // A fresh view keeps Node and browsers from complaining about a shared buffer.
  const copy = new Uint8Array(data);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', copy));
}

function toHex(bytes: Bytes): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Bytes {
  const clean = hex.replace(/\s+/g, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function buildCms(options: {
  certificate: CertParts;
  signerKey: CryptoKey;
  contentDigest: Bytes;
  signingTime: Date;
}): Promise<{ der: Bytes }> {
  const digestAlgorithm = sequence(objectId(OID_SHA256), nul());
  const certificateHash = await sha256(options.certificate.der);

  // SigningCertificateV2 ::= SEQUENCE { certs SEQUENCE OF ESSCertIDv2 }
  // ESSCertIDv2 ::= SEQUENCE { certHash OCTET STRING, ... }
  const signingCertificate = sequence(
    objectId(OID_SIGNING_CERT_V2),
    setOf(sequence(sequence(sequence(octetString(certificateHash))))),
  );

  const attributes = [
    sequence(objectId(OID_CONTENT_TYPE), setOf(objectId(OID_DATA))),
    sequence(objectId(OID_MESSAGE_DIGEST), setOf(octetString(options.contentDigest))),
    sequence(objectId(OID_SIGNING_TIME), setOf(utcTime(options.signingTime))),
    signingCertificate,
  ];

  // The signature covers the attributes encoded as a DER SET OF, even though
  // they are written into SignerInfo as [0] IMPLICIT.
  const signedAttrs = setOf(...attributes);
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'RSASSA-PKCS1-v1_5' },
      options.signerKey,
      new Uint8Array(signedAttrs),
    ),
  );

  const signerInfo = sequence(
    integerFrom(1),
    // IssuerAndSerialNumber
    sequence(options.certificate.issuer, options.certificate.serial),
    digestAlgorithm,
    der(0xa0, contentOf(signedAttrs, tlvAt(signedAttrs, 0))),
    sequence(objectId(OID_RSA_SHA256), nul()),
    octetString(signature),
  );

  const signedData = sequence(
    integerFrom(1),
    setOf(digestAlgorithm),
    sequence(objectId(OID_DATA)),
    der(0xa0, options.certificate.der), // [0] IMPLICIT SET OF Certificate
    setOf(signerInfo),
  );

  return { der: sequence(objectId(OID_SIGNED_DATA), der(0xa0, signedData)) };
}

/* -------------------------------------------------------------------------- */
/*                                  signing                                   */
/* -------------------------------------------------------------------------- */

export interface PadesOptions {
  certificatePem: string;
  privateKeyPem: string;
  reason?: string;
  location?: string;
  name?: string;
  pageIndex?: number;
}

export interface PadesSummary {
  signer: string;
  signedAt: number;
  /** SHA-256 of the signed byte ranges, hex. */
  digest: string;
  page: number;
}

/** Find the reserved `/Contents <000…>` hole in the serialised file. */
function locateSignatureHole(bytes: Bytes): { start: number; end: number } | null {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0x3c) continue; // '<'
    let at = i + 1;
    let zeros = 0;
    while (at < bytes.length && bytes[at] === 0x30) {
      zeros++;
      at++;
    }
    if (zeros < 512 || bytes[at] !== 0x3e) continue; // '>'
    return { start: i, end: at + 1 };
  }
  return null;
}

export async function signPdfPades(
  bytes: Uint8Array,
  options: PadesOptions,
): Promise<{ bytes: Uint8Array; summary: PadesSummary }> {
  const certificateDer = pemToDer(options.certificatePem, ['CERTIFICATE']);
  const certificate = readCertificate(certificateDer);

  const keyPem = options.privateKeyPem;
  const keyDer = pemToDer(keyPem, ['PRIVATE KEY', 'RSA PRIVATE KEY']);
  const pkcs8 = keyPem.includes('BEGIN RSA PRIVATE KEY') ? toPkcs8(keyDer) : keyDer;
  const signerKey = await crypto.subtle.importKey(
    'pkcs8',
    new Uint8Array(pkcs8),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  if (!pages.length) throw new Error('Add a page before signing.');
  const pageIndex = Math.min(Math.max(options.pageIndex ?? pages.length - 1, 0), pages.length - 1);
  const page: PDFPage = pages[pageIndex];

  const signedAt = new Date();
  const signerName = options.name?.trim() || 'RudraPDF signer';
  const reason = options.reason?.trim() || 'Digitally signed with RudraPDF';
  const placeholder = '0'.repeat(SIGNATURE_BYTES * 2);

  const signatureDict = doc.context.obj({
    Type: 'Sig',
    Filter: 'Adobe.PPKLite',
    SubFilter: 'ETSI.CAdES.detached',
    ByteRange: [0, 0, 0, 0],
    Contents: PDFHexString.of(placeholder),
    Name: PDFString.of(signerName),
    Reason: PDFString.of(reason),
    ...(options.location?.trim() ? { Location: PDFString.of(options.location.trim()) } : {}),
    M: PDFString.of(pdfDate(signedAt)),
  });
  const signatureRef = doc.context.register(signatureDict);

  // A visible strip, so a reader who never opens the signature panel can see
  // the file is signed. The widget itself is placed over the same strip.
  const width = page.getWidth();
  const height = page.getHeight();
  const boxWidth = Math.min(210, Math.max(120, width - 80));
  const boxHeight = 54;
  const x = Math.max(36, width - boxWidth - 36);
  const y = 36;

  const font = await doc.embedFont('Helvetica');
  page.drawRectangle({
    x,
    y,
    width: boxWidth,
    height: boxHeight,
    color: rgb(0.96, 0.97, 1),
    borderColor: rgb(0.65, 0.72, 0.95),
    borderWidth: 1,
  });
  page.drawText('Digitally signed', {
    x: x + 10,
    y: y + boxHeight - 18,
    size: 9,
    font,
    color: rgb(0.16, 0.22, 0.45),
  });
  page.drawText(safeText(signerName).slice(0, 34), {
    x: x + 10,
    y: y + boxHeight - 32,
    size: 7,
    font,
    color: rgb(0.3, 0.34, 0.42),
  });
  page.drawText(`${pdfDate(signedAt).replace('D:', '')} UTC`, {
    x: x + 10,
    y: y + 10,
    size: 7,
    font,
    color: rgb(0.45, 0.48, 0.55),
  });
  void height;

  const widgetRef = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Widget',
      FT: 'Sig',
      Rect: [x, y, x + boxWidth, y + boxHeight],
      T: PDFString.of(`Signature-${Date.now().toString(36)}`),
      V: signatureRef,
      F: 4,
      P: page.ref,
    }),
  );

  const annotsKey = PDFName.of('Annots');
  const annots = page.node.lookupMaybe(annotsKey, PDFArray);
  if (annots) annots.push(widgetRef);
  else page.node.set(annotsKey, doc.context.obj([widgetRef]));

  const formKey = PDFName.of('AcroForm');
  let form = doc.catalog.lookupMaybe(formKey, PDFDict);
  if (!form) {
    form = doc.context.obj({ Fields: [], SigFlags: 3 });
    doc.catalog.set(formKey, form);
  }
  form.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  const fieldsKey = PDFName.of('Fields');
  const fields = form.lookupMaybe(fieldsKey, PDFArray);
  if (fields) fields.push(widgetRef);
  else form.set(fieldsKey, doc.context.obj([widgetRef]));

  // Object streams are disabled so the placeholder and /ByteRange stay visible
  // in the serialised bytes; the numbers can shift as they are written, so the
  // range is recomputed until two saves agree on where the hole is.
  let saved = await doc.save({ useObjectStreams: false });
  let hole = locateSignatureHole(saved);
  let range: number[] = [];
  for (let attempt = 0; attempt < 8; attempt++) {
    if (!hole) throw new Error('Could not reserve room for the signature in this PDF.');
    const next = [0, hole.start, hole.end, saved.length - hole.end];
    if (range.length === 4 && next.every((value, index) => value === range[index])) break;
    range = next;
    signatureDict.set(PDFName.of('ByteRange'), doc.context.obj(range));
    saved = await doc.save({ useObjectStreams: false });
    hole = locateSignatureHole(saved);
  }
  if (!hole || range.length !== 4) throw new Error('Could not place the signature in this PDF.');

  // The signed bytes are everything outside the /Contents hole.
  const head = saved.subarray(0, range[1]);
  const tail = saved.subarray(range[2], range[2] + range[3]);
  const contentDigest = await sha256(concat([head, tail]));

  const cms = await buildCms({ certificate, signerKey, contentDigest, signingTime: signedAt });
  const hex = toHex(cms.der).padEnd((hole.end - hole.start - 2), '0');

  const output = saved.slice();
  output.set(new TextEncoder().encode(hex), hole.start + 1);

  return {
    bytes: output,
    summary: {
      signer: signerName,
      signedAt: signedAt.getTime(),
      digest: toHex(contentDigest),
      page: pageIndex + 1,
    },
  };
}

function safeText(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\u0020-\u00ff]/g, '?');
}

/* -------------------------------------------------------------------------- */
/*                                verification                                */
/* -------------------------------------------------------------------------- */

export interface PadesVerification {
  valid: boolean;
  /** SHA-256 fingerprint of the signing certificate, hex. */
  certificate: string | null;
  signedAt: string | null;
  reason: string | null;
  problems: string[];
}

interface CmsParts {
  certificate: Bytes;
  signedAttrs: Bytes;
  signature: Bytes;
  messageDigest: Bytes | null;
  signingTime: string | null;
  certificateHash: Bytes | null;
  reason: string | null;
}

function readCms(der: Bytes): CmsParts {
  const info = tlvAt(der, 0);
  const contentType = tlvAt(der, info.contentStart);
  if (!equalBytes(contentOf(der, contentType), contentOf(objectId(OID_SIGNED_DATA), tlvAt(objectId(OID_SIGNED_DATA), 0)))) {
    throw new Error('This is not a CMS SignedData signature.');
  }
  const explicit = tlvAt(der, contentType.end);
  const signedData = tlvAt(der, explicit.contentStart);
  let at = signedData.contentStart;
  at = tlvAt(der, at).end; // version
  at = tlvAt(der, at).end; // digestAlgorithms
  at = tlvAt(der, at).end; // encapContentInfo
  const certificates = tlvAt(der, at);
  at = certificates.end;
  const signerInfos = tlvAt(der, at);

  const certificate = der.slice(
    certificates.contentStart,
    tlvAt(der, certificates.contentStart).end,
  );
  const signerInfo = tlvAt(der, signerInfos.contentStart);
  let pointer = signerInfo.contentStart;
  pointer = tlvAt(der, pointer).end; // version
  pointer = tlvAt(der, pointer).end; // sid
  pointer = tlvAt(der, pointer).end; // digestAlgorithm
  const signedAttrsField = tlvAt(der, pointer);
  pointer = signedAttrsField.end;
  pointer = tlvAt(der, pointer).end; // signatureAlgorithm
  const signatureField = tlvAt(der, pointer);

  // Signed attributes are stored as [0] IMPLICIT but verified as a SET OF.
  const signedAttrs = der.slice(signedAttrsField.start, signedAttrsField.end);
  signedAttrs[0] = 0x31;

  let messageDigest: Bytes | null = null;
  let certificateHash: Bytes | null = null;
  let signingTime: string | null = null;
  const digestOid = contentOf(objectId(OID_MESSAGE_DIGEST), tlvAt(objectId(OID_MESSAGE_DIGEST), 0));
  const certOid = contentOf(objectId(OID_SIGNING_CERT_V2), tlvAt(objectId(OID_SIGNING_CERT_V2), 0));
  const timeOid = contentOf(objectId(OID_SIGNING_TIME), tlvAt(objectId(OID_SIGNING_TIME), 0));

  const attrsEnd = signedAttrsField.end;
  let attrAt = signedAttrsField.contentStart;
  while (attrAt < attrsEnd) {
    const attribute = tlvAt(der, attrAt);
    attrAt = attribute.end;
    const attrOid = tlvAt(der, attribute.contentStart);
    const values = tlvAt(der, attrOid.end);
    const firstValue = tlvAt(der, values.contentStart);
    const oidBytes = contentOf(der, attrOid);
    if (equalBytes(oidBytes, digestOid)) {
      messageDigest = der.slice(firstValue.contentStart, firstValue.end);
    } else if (equalBytes(oidBytes, timeOid)) {
      signingTime = new TextDecoder().decode(der.slice(firstValue.contentStart, firstValue.end));
    } else if (equalBytes(oidBytes, certOid)) {
      // SET -> SEQUENCE { certs SEQUENCE OF } -> ESSCertIDv2 -> hash
      const outer = tlvAt(der, firstValue.contentStart);
      const list = tlvAt(der, outer.contentStart);
      const essCert = tlvAt(der, list.contentStart);
      const hash = tlvAt(der, essCert.contentStart);
      certificateHash = der.slice(hash.contentStart, hash.end);
    }
  }

  return {
    certificate,
    signedAttrs,
    signature: der.slice(signatureField.contentStart, signatureField.end),
    messageDigest,
    signingTime,
    certificateHash,
    reason: null,
  };
}

/** Check a signed PDF's signature against the bytes it claims to cover. */
export async function verifyPadesSignature(bytes: Uint8Array): Promise<PadesVerification> {
  const problems: string[] = [];
  const text = new TextDecoder('latin1').decode(bytes);
  const rangeMatch = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(text);
  const contentsMatch = /\/Contents\s*<([0-9a-fA-F]{256,})>/.exec(text);
  if (!rangeMatch || !contentsMatch) {
    return { valid: false, certificate: null, signedAt: null, reason: null, problems: ['This file has no PAdES signature.'] };
  }
  const range = rangeMatch.slice(1, 5).map(Number);

  let cms: CmsParts;
  try {
    const der = fromHex(contentsMatch[1]);
    const outer = tlvAt(der, 0);
    cms = readCms(der.slice(0, outer.end));
  } catch (error) {
    return {
      valid: false,
      certificate: null,
      signedAt: null,
      reason: null,
      problems: [`The signature could not be decoded: ${error instanceof Error ? error.message : 'malformed CMS'}.`],
    };
  }

  const certificateFingerprint = toHex(await sha256(cms.certificate));

  if (range[2] + range[3] > bytes.length) {
    problems.push('The signed byte range extends past the end of the file.');
  }
  const covered = concat([bytes.subarray(range[0], range[0] + range[1]), bytes.subarray(range[2], range[2] + range[3])]);
  const digest = await sha256(covered);
  if (!cms.messageDigest) problems.push('The signature has no message digest attribute.');
  else if (!equalBytes(digest, cms.messageDigest)) {
    problems.push('The document changed after it was signed.');
  }

  if (cms.certificateHash) {
    const certificateHash = await sha256(cms.certificate);
    if (!equalBytes(certificateHash, cms.certificateHash)) {
      problems.push('The signature was made with a different certificate than the one it carries.');
    }
  } else {
    problems.push('The signature does not name its signing certificate.');
  }

  try {
    const certificates = readCertificate(cms.certificate);
    const key = await crypto.subtle.importKey(
      'spki',
      new Uint8Array(certificates.spki),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      key,
      new Uint8Array(cms.signature),
      new Uint8Array(cms.signedAttrs),
    );
    if (!ok) problems.push('The RSA signature does not verify against the signing certificate.');
  } catch (error) {
    problems.push(`The signing certificate could not be used: ${error instanceof Error ? error.message : 'unknown error'}.`);
  }

  return {
    valid: problems.length === 0,
    certificate: certificateFingerprint,
    signedAt: cms.signingTime,
    reason: cms.reason,
    problems,
  };
}

function equalBytes(a: Bytes, b: Bytes): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
