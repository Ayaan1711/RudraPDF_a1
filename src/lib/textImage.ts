import { cssFont, measureText, wrapText } from './geometry';

/**
 * Text the standard PDF fonts cannot encode (Cyrillic, Greek, Arabic, CJK,
 * emoji, ...) is drawn by the browser into a high-resolution image instead of
 * being replaced with "?". The browser already renders those scripts with the
 * system fonts the editor showed, so nothing has to be downloaded, installed
 * or uploaded, and no single bundled font would have covered every script.
 */
const SUPERSAMPLE = 4;
const MAX_CANVAS_PX = 4096;

/** Characters WinAnsiEncoding has a slot for beyond Latin-1 spaces. */
const WINANSI_EXTRAS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const WINANSI_SAFE = new RegExp(
  `^[\\t\\n\\r\\u0020-\\u007e\\u00a0-\\u00ff${WINANSI_EXTRAS}]*$`,
);

/** True when a standard PDF font can draw every character of the text. */
export function isWinAnsiText(text: string): boolean {
  return WINANSI_SAFE.test(text);
}

export interface RasterTextOptions {
  text: string;
  /** Box width in points; lines wrap to it. Ignored when wrap is false. */
  maxWidth: number;
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  color: string;
  /** Distance from the top of the block to the first baseline, in points. */
  ascent?: number;
  maxLines?: number;
  /** Wrap to maxWidth, or keep the text on the lines it already has. */
  wrap?: boolean;
}

export interface RasterText {
  png: Uint8Array;
  width: number;
  height: number;
  ascent: number;
  lines: string[];
}

function fontSpec(family: string, bold: boolean, italic: boolean, size: number): string {
  const stack = cssFont(family, bold, italic);
  const families = stack.replace('italic ', '').replace('bold ', '');
  return `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${families}`;
}

export async function rasterizeText(options: RasterTextOptions): Promise<RasterText> {
  const { text, fontSize, lineHeight, fontFamily, bold, italic, color } = options;
  const stack = cssFont(fontFamily, bold, italic);
  const wrapped =
    options.wrap === false ? text.split('\n') : wrapText(text, options.maxWidth, fontSize, stack);
  const lines = options.maxLines ? wrapped.slice(0, options.maxLines) : wrapped;
  const ascent = options.ascent ?? fontSize * 0.98;
  const descent = Math.max(fontSize * 0.3, 2);
  const measured = lines.reduce((max, line) => Math.max(max, measureText(line, stack, fontSize)), 0);
  const width = Math.max(options.wrap === false ? 0 : options.maxWidth, measured, 1);
  const height = Math.max(ascent + Math.max(lines.length - 1, 0) * lineHeight + descent, 1);
  const scale = Math.max(0.1, Math.min(SUPERSAMPLE, MAX_CANVAS_PX / width, MAX_CANVAS_PX / height));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable, so this text cannot be drawn.');
  ctx.scale(scale, scale);
  ctx.font = fontSpec(fontFamily, bold, italic, fontSize);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) ctx.fillText(lines[i], 0, ascent + i * lineHeight);
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), 'image/png');
  });
  if (!blob) throw new Error('The text image could not be encoded.');
  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    width,
    height,
    ascent,
    lines,
  };
}
