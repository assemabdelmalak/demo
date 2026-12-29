import { describe, expect, it } from 'vitest';

import { checkTranslation } from './check-translation.js';

describe('checkTranslation (ADR-079)', () => {
  it.each([
    [{ en: 'Grilled chicken' }, 'ar', 'دجاج مشوي', 'دجاج مشوي'],
    [{ ar: 'فتّوش' }, 'en', '  Fattoush ', 'Fattoush'],
    [{ en: '12 pieces' }, 'ar', '١٢ قطعة', '١٢ قطعة'],
    [{ en: '2 eggs any style' }, 'ar', 'بيضتان كما تحب', 'بيضتان كما تحب'],
    [{ en: '7UP' }, 'ar', '7 أب', '7 أب'],
    [{ ar: 'كبة نية' }, 'fr', 'Kibbeh nayyeh', 'Kibbeh nayyeh'],
    // Characters nobody sees go.
    [{ ar: 'حمص' }, 'en', 'Hum\u200bmus\u202e', 'Hummus'],
  ] as const)('keeps %j in %s as "%s"', (source, locale, given, text) => {
    expect(checkTranslation(source, locale, given, 120)).toEqual({ ok: true, text });
  });

  it.each([
    [{ en: 'Hummus' }, 'ar', ' ', 'empty'],
    [{ en: 'Hummus' }, 'ar', 'Hummus', 'wrong_script'],
    [{ ar: 'حمص' }, 'en', 'حمص', 'wrong_script'],
    [{ ar: 'حمص' }, 'fr', 'Houmous (حمص)', 'wrong_script'],
    [{ en: 'Hummus' }, 'ar', '…', 'wrong_script'],
    [{ en: 'Mixed grill' }, 'ar', 'مشاوي مشكلة لشخصين ٢', 'number_added'],
    [{ en: 'Mixed grill, 500 g' }, 'fr', 'Grillades mixtes, 600 g', 'number_added'],
    [{ en: 'Hummus' }, 'fr', 'Houmous, www.example.com', 'contact'],
    [{ en: 'Brownie' }, 'fr', 'Brownie sans noix', 'allergen_claim'],
    [{ en: 'Hummus' }, 'fr', 'H'.repeat(121), 'too_long'],
  ] as const)('refuses for %j in %s "%s": %s', (source, locale, given, reason) => {
    expect(checkTranslation(source, locale, given, 120)).toEqual({ ok: false, reason });
  });
});
