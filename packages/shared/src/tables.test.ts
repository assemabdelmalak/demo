import { describe, expect, it } from 'vitest';

import { generateQrToken } from './node.js';
import {
  isQrToken,
  QR_TOKEN_ALPHABET,
  QR_TOKEN_BITS,
  QR_TOKEN_LENGTH,
  qrModulesPath,
  qrTokenSchema,
  shortTableUrl,
  tableUrl,
} from './tables.js';

describe('table QR tokens (ADR-043)', () => {
  it('has 58 characters with none that read alike', () => {
    expect(QR_TOKEN_ALPHABET).toHaveLength(58);
    expect(new Set(QR_TOKEN_ALPHABET).size).toBe(58);
    for (const confusable of ['0', 'O', 'I', 'l'])
      expect(QR_TOKEN_ALPHABET).not.toContain(confusable);
  });

  it('carries about 70 bits', () => {
    expect(QR_TOKEN_BITS).toBeGreaterThan(70);
    expect(QR_TOKEN_BITS).toBeLessThan(71);
  });

  it('generates 12 base58 characters', () => {
    for (let i = 0; i < 200; i += 1) {
      const token = generateQrToken();
      expect(token).toHaveLength(QR_TOKEN_LENGTH);
      expect(isQrToken(token)).toBe(true);
      expect(qrTokenSchema.safeParse(token).success).toBe(true);
    }
  });

  it('never repeats and is not sequential', () => {
    const tokens = Array.from({ length: 5000 }, generateQrToken);
    expect(new Set(tokens).size).toBe(tokens.length);
    const sorted = [...tokens].sort();
    expect(sorted).not.toEqual(tokens);
  });

  it('uses every character about equally often', () => {
    // 20 000 tokens × 12 characters ≈ 4138 draws per character. A chi-squared statistic over 57
    // degrees of freedom stays far below 120 for a uniform source (p < 1e-5 above it), and a
    // `byte % 58` bias would push the first characters about 50 % above the rest.
    const counts = new Map<string, number>();
    for (let i = 0; i < 20_000; i += 1) {
      for (const char of generateQrToken()) counts.set(char, (counts.get(char) ?? 0) + 1);
    }
    expect(counts.size).toBe(58);
    const draws = 20_000 * QR_TOKEN_LENGTH;
    const expected = draws / 58;
    let chiSquared = 0;
    for (const char of QR_TOKEN_ALPHABET) {
      const count = counts.get(char) ?? 0;
      chiSquared += (count - expected) ** 2 / expected;
    }
    expect(chiSquared).toBeLessThan(120);
  });

  it('refuses anything else', () => {
    for (const bad of [
      '',
      'abc',
      '123456789ABCD',
      '12345678 ABC',
      '0123456789AB',
      'O23456789ABC',
      'l23456789ABC',
      'I23456789ABC',
      '12345678٩ABC',
      42,
      null,
    ]) {
      expect(isQrToken(bad)).toBe(false);
    }
  });
});

describe('table links', () => {
  it('builds the diner address with and without a trailing slash', () => {
    expect(tableUrl('https://m.example.com', 'abcdefghijkm')).toBe(
      'https://m.example.com/t/abcdefghijkm',
    );
    expect(tableUrl('http://localhost:3000/', 'abcdefghijkm')).toBe(
      'http://localhost:3000/t/abcdefghijkm',
    );
  });

  it('drops any number of trailing slashes', () => {
    expect(tableUrl('https://m.example.com///', 'abcdefghijkm')).toBe(
      'https://m.example.com/t/abcdefghijkm',
    );
    expect(tableUrl(`https://m.example.com${'/'.repeat(50_000)}`, 'abcdefghijkm')).toBe(
      'https://m.example.com/t/abcdefghijkm',
    );
  });

  it('prints the address without its scheme', () => {
    expect(shortTableUrl('https://m.example.com/', 'abcdefghijkm')).toBe(
      'm.example.com/t/abcdefghijkm',
    );
  });
});

describe('qrModulesPath', () => {
  it('draws each run of dark modules once', () => {
    expect(
      qrModulesPath([
        [true, true, false, true],
        [false, false, false, false],
        [true, true, true, true],
      ]),
    ).toBe('M0 0h2v1h-2zM3 0h1v1h-1zM0 2h4v1h-4z');
  });

  it('is empty for a light matrix', () => {
    expect(qrModulesPath([[false, false]])).toBe('');
  });
});
