import type { Annot, Pt, Style } from './types';

export const uid = (): string =>
  `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const clamp = (v: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, v));

export const DEFAULT_STYLE: Style = {
  color: '#f5c518',
  opacity: 1,
  strokeWidth: 2,
  filled: false,
  fontSize: 14,
  fontFamily: 'Helvetica',
  bold: false,
  italic: false,
};

export const HIGHLIGHT_COLORS = ['#f5c518', '#7ee787', '#7cc4ff', '#ff9ecd', '#ffa657'];
export const INK_COLORS = ['#e11d48', '#2563eb', '#059669', '#111827', '#7c3aed', '#ea580c'];
export const SWATCHES = [
  '#111827',
  '#e11d48',
  '#ea580c',
  '#f5c518',
  '#059669',
  '#2563eb',
  '#7c3aed',
  '#ffffff',
];

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const n = parseInt(full || '000000', 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

export function baseAnnot(page: number, style: Style, partial: Partial<Annot>): Annot {
  return {
    id: uid(),
    page,
    kind: 'rect',
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    color: style.color,
    opacity: style.opacity,
    strokeWidth: style.strokeWidth,
    filled: style.filled,
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    bold: style.bold,
    italic: style.italic,
    ...partial,
  };
}

export function annotBounds(a: Annot): { x: number; y: number; w: number; h: number } {
  if (a.kind === 'ink') {
    const pts = a.points ?? [];
    if (!pts.length) return { x: a.x, y: a.y, w: a.w, h: a.h };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const pad = a.strokeWidth / 2 + 1;
    return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
  }
  if (a.kind === 'line' || a.kind === 'arrow') {
    const x1 = a.x1 ?? a.x;
    const y1 = a.y1 ?? a.y;
    const x2 = a.x2 ?? a.x + a.w;
    const y2 = a.y2 ?? a.y + a.h;
    const pad = a.strokeWidth / 2 + 3;
    return {
      x: Math.min(x1, x2) - pad,
      y: Math.min(y1, y2) - pad,
      w: Math.abs(x2 - x1) + pad * 2,
      h: Math.abs(y2 - y1) + pad * 2,
    };
  }
  return { x: a.x, y: a.y, w: a.w, h: a.h };
}

export function moveAnnot(a: Annot, dx: number, dy: number): Annot {
  const next: Annot = { ...a, x: a.x + dx, y: a.y + dy };
  if (a.kind === 'ink' && a.points) next.points = a.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  if (a.kind === 'line' || a.kind === 'arrow') {
    next.x1 = (a.x1 ?? 0) + dx;
    next.y1 = (a.y1 ?? 0) + dy;
    next.x2 = (a.x2 ?? 0) + dx;
    next.y2 = (a.y2 ?? 0) + dy;
  }
  return next;
}

export function cssFont(family: string, bold: boolean, italic: boolean): string {
  const map: Record<string, string> = {
    Helvetica: 'Helvetica, Arial, sans-serif',
    Times: '"Times New Roman", Times, serif',
    Courier: 'Courier, "Courier New", monospace',
  };
  return `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${map[family] ?? 'sans-serif'}`;
}

let measureCtx: CanvasRenderingContext2D | null = null;

export function measureText(text: string, font: string, size: number): number {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.52;
  measureCtx.font = `${font.includes('italic') ? 'italic ' : ''}${
    font.includes('bold') ? 'bold ' : ''
  }${size}px ${font.replace('italic ', '').replace('bold ', '')}`;
  return measureCtx.measureText(text).width;
}

/** Greedy wrap that respects explicit newlines and long words. */
export function wrapText(
  text: string,
  maxWidth: number,
  size: number,
  font = 'Helvetica, Arial, sans-serif',
): string[] {
  const out: string[] = [];
  const bold = /\bbold\b/.test(font);
  for (const rawLine of text.split('\n')) {
    if (rawLine === '') {
      out.push('');
      continue;
    }
    const words = rawLine.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      if (word === '') continue;
      const candidate = line + word;
      const width = measureText(candidate, font, size);
      if (width > maxWidth && line.trim() !== '') {
        out.push(line.trimEnd());
        line = word.trimStart();
      } else {
        line = candidate;
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export const pageLabel = (index: number): string => `Page ${index + 1}`;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isBoxKind(kind: Annot['kind']): boolean {
  return kind !== 'ink' && kind !== 'line' && kind !== 'arrow';
}

export const findAnnot = (annots: Annot[], id: string | null): Annot | undefined =>
  id ? annots.find((a) => a.id === id) : undefined;

export function pointInAnnot(a: Annot, p: Pt): boolean {
  const b = annotBounds(a);
  return p.x >= b.x - 2 && p.x <= b.x + b.w + 2 && p.y >= b.y - 2 && p.y <= b.y + b.h + 2;
}
