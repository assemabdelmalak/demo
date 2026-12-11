import { describe, expect, it } from 'vitest';

import {
  bpsToPercent,
  formatDateTime,
  formatNumber,
  formatTime,
  parseWholeNumber,
  percentToBps,
  westernDigits,
} from './numbers';

describe('westernDigits', () => {
  it('reads Arabic-Indic and Persian digits as 0–9', () => {
    expect(westernDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(westernDigits('۱۲۳')).toBe('123');
    expect(westernDigits('a1٫٥')).toBe('a1٫5');
  });
});

describe('parseWholeNumber', () => {
  it('accepts digits with the usual thousands separators', () => {
    for (const text of ['89500', '89,500', ' 89 500 ', '٨٩٬٥٠٠', '89\u00a0500', "89'500"]) {
      expect(parseWholeNumber(text), text).toBe(89_500);
    }
  });

  it('refuses decimals, signs, letters and empty text', () => {
    for (const text of [
      '89.5',
      '89500.00',
      '-1',
      '+5',
      '1e5',
      'abc',
      '',
      ' ',
      '1234567890123456',
    ]) {
      expect(parseWholeNumber(text), text).toBeNull();
    }
  });
});

describe('percentToBps and bpsToPercent', () => {
  it('reads a percentage as basis points', () => {
    expect(percentToBps('11')).toBe(1_100);
    expect(percentToBps('11.5')).toBe(1_150);
    expect(percentToBps('0,25')).toBe(25);
    expect(percentToBps(' ١١٫٥ % ')).toBe(1_150);
    expect(percentToBps('0')).toBe(0);
    expect(percentToBps('30.00')).toBe(3_000);
  });

  it('refuses more than two decimals and anything not a percentage', () => {
    for (const text of ['11.555', '', '.5', '5.', '-1', 'eleven', '1,000.5', '1234']) {
      expect(percentToBps(text), text).toBeNull();
    }
  });

  it('writes basis points as the shortest percentage', () => {
    expect(bpsToPercent(1_100)).toBe('11');
    expect(bpsToPercent(1_150)).toBe('11.5');
    expect(bpsToPercent(25)).toBe('0.25');
    expect(bpsToPercent(0)).toBe('0');
    expect(bpsToPercent(3_000)).toBe('30');
  });

  it('round-trips every basis point up to 999.99 %, with no float error', () => {
    const wrong: number[] = [];
    for (let bps = 0; bps <= 99_999; bps += 1) {
      if (percentToBps(bpsToPercent(bps)) !== bps) wrong.push(bps);
    }
    expect(wrong).toEqual([]);
  });
});

describe('formatting', () => {
  it('shows Western digits in Arabic too', () => {
    expect(formatNumber(89_500, 'en')).toBe('89,500');
    expect(formatNumber(89_500, 'ar')).toMatch(/^89.500$/);
    expect(formatDateTime('2026-12-08T12:05:00Z', 'ar', 'Asia/Beirut')).toMatch(/14:05|2:05/);
    expect(formatDateTime('2026-12-08T12:05:00Z', 'ar', 'Asia/Beirut')).not.toMatch(/[٠-٩]/);
  });

  it('shows a time of day in the restaurant’s timezone, with Western digits', () => {
    expect(formatTime('2026-12-08T12:05:00Z', 'en', 'Asia/Beirut')).toMatch(/^(14:05|2:05\sPM)$/);
    expect(formatTime('2026-12-08T12:05:00Z', 'ar', 'Asia/Beirut')).toMatch(/14:05|2:05/);
    expect(formatTime('2026-12-08T12:05:00Z', 'ar', 'Asia/Beirut')).not.toMatch(/[٠-٩]/);
  });
});
