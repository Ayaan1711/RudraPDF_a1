export type Tool =
  | 'select'
  | 'hand'
  | 'highlight'
  | 'text'
  | 'note'
  | 'ink'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'redact'
  | 'image'
  | 'eraser'
  | 'field';

export type AnnotKind =
  | 'highlight'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'ink'
  | 'text'
  | 'note'
  | 'image'
  | 'redact';

export type FontFamily = 'Helvetica' | 'Times' | 'Courier';

export interface Pt {
  x: number;
  y: number;
}

/**
 * Annotations are stored in "display space": page coordinates at scale 1 with
 * the page's /Rotate already applied, origin at the top-left. This makes the
 * editor overlay trivially correct at every zoom level; export maps the
 * coordinates back into PDF user space.
 */
export interface Annot {
  id: string;
  page: number;
  kind: AnnotKind;
  x: number;
  y: number;
  w: number;
  h: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  points?: Pt[];
  text?: string;
  imageData?: string;
  color: string;
  opacity: number;
  strokeWidth: number;
  filled: boolean;
  fontSize: number;
  fontFamily: FontFamily;
  bold: boolean;
  italic: boolean;
}

export interface Style {
  color: string;
  opacity: number;
  strokeWidth: number;
  filled: boolean;
  fontSize: number;
  fontFamily: FontFamily;
  bold: boolean;
  italic: boolean;
}

export interface DocMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
}

export type FormFieldType =
  | 'text'
  | 'checkbox'
  | 'dropdown'
  | 'radio'
  | 'optionlist'
  | 'button'
  | 'unknown';

export interface FormFieldInfo {
  name: string;
  type: FormFieldType;
  value: string | boolean | string[];
  options: string[];
  multiline: boolean;
  readOnly: boolean;
}

export type FormValues = Record<string, string | boolean | string[]>;

export interface PageSize {
  width: number;
  height: number;
}

export interface DocState {
  bytes: Uint8Array;
  annotations: Annot[];
  name: string;
  dirty: boolean;
}

export interface ExportSettings {
  fileName: string;
  applyRedactions: boolean;
  pageNumbers: boolean;
  flattenForms: boolean;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkOpacity: number;
  /** Page-indexed text to add as an invisible, searchable layer. */
  ocrText?: string[];
}

export interface ToastMsg {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
}

export interface PdfFile {
  bytes: Uint8Array;
  name: string;
}
