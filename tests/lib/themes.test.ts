// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_THEME, THEMES } from '../../src/lib/themes';

const css = readFileSync(new URL('../../src/themes.css', import.meta.url), 'utf8');

describe('themes', () => {
  it('ships at least ten themes with unique ids', () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(THEMES.length);
    expect(THEMES.some((theme) => theme.id === DEFAULT_THEME)).toBe(true);
  });

  it('defines every theme in the stylesheet', () => {
    for (const theme of THEMES) {
      expect(css).toContain(`[data-theme='${theme.id}']`);
    }
  });
});
