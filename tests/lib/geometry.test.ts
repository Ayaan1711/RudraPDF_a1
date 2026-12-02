import { describe, expect, it } from 'vitest';
import { clamp, formatBytes, hexToRgb, pageLabel, uid } from '../../src/lib/geometry';

describe('geometry helpers', () => {
  it('clamps values', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
  });

  it('converts hex to rgb', () => {
    expect(hexToRgb('#ff0000')).toEqual({ r: 1, g: 0, b: 0 });
    expect(hexToRgb('#00ff00')).toEqual({ r: 0, g: 1, b: 0 });
  });

  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
  });

  it('labels pages starting at 1', () => {
    expect(pageLabel(0)).toBe('Page 1');
    expect(pageLabel(4)).toBe('Page 5');
  });

  it('produces unique ids', () => {
    const a = uid();
    const b = uid();
    expect(a).not.toBe(b);
    expect(typeof a).toBe('string');
  });
});
