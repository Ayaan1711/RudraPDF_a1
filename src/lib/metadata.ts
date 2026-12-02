import { PDFDocument } from 'pdf-lib';
import type { DocMetadata } from './types';

export async function readPdfMetadata(bytes: Uint8Array): Promise<DocMetadata> {
  const meta: DocMetadata = {
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: '',
    producer: '',
  };
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    meta.title = doc.getTitle() ?? '';
    meta.author = doc.getAuthor() ?? '';
    meta.subject = doc.getSubject() ?? '';
    meta.keywords = (doc.getKeywords() ?? '').toString();
    meta.creator = doc.getCreator() ?? '';
    meta.producer = doc.getProducer() ?? '';
  } catch {
    /* best-effort */
  }
  return meta;
}
