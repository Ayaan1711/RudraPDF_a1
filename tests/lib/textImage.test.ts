import { describe, expect, it } from 'vitest';
import { isWinAnsiText } from '../../src/lib/textImage';

describe('isWinAnsiText', () => {
  it('accepts plain Latin text', () => {
    expect(isWinAnsiText('Hello, world!')).toBe(true);
    expect(isWinAnsiText('Cafe')).toBe(true);
  });

  it('accepts the WinAnsi punctuation range', () => {
    expect(isWinAnsiText('em—dash en–dash “quotes”')).toBe(true);
  });

  it('rejects Cyrillic', () => {
    expect(isWinAnsiText('Привет')).toBe(false);
  });

  it('rejects Greek', () => {
    expect(isWinAnsiText('Ωμέγα')).toBe(false);
  });

  it('rejects CJK', () => {
    expect(isWinAnsiText('你好')).toBe(false);
  });

  it('rejects emoji', () => {
    expect(isWinAnsiText('hi 😀')).toBe(false);
  });

  it('treats empty string as WinAnsi', () => {
    expect(isWinAnsiText('')).toBe(true);
  });
});
