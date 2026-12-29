import { describe, expect, it } from 'vitest';

import {
  cleanMeta,
  machineLocales,
  marksAfterEdit,
  ownWords,
  type TranslationMeta,
  translationMetaSchema,
  withMachine,
} from './meta.js';

const META: TranslationMeta = { name: { ar: 'machine', fr: 'machine', en: 'owner' } };

describe('who wrote a text (ADR-079)', () => {
  it('marks, and tells the owner’s words from the machine’s', () => {
    expect(withMachine({}, 'name', ['ar'])).toEqual({ name: { ar: 'machine' } });
    expect(withMachine(META, 'description', [])).toBe(META);
    expect(machineLocales(META, 'name')).toEqual(['ar', 'fr']);
    expect(ownWords({ en: 'Fries', ar: 'بطاطا', fr: 'Frites' }, META, 'name')).toEqual({
      en: 'Fries',
    });
    expect(ownWords({ ar: 'بطاطا' }, {}, 'name')).toEqual({ ar: 'بطاطا' });
    expect(cleanMeta({ name: {}, description: { en: 'machine' } })).toEqual({
      description: { en: 'machine' },
    });
    expect(translationMetaSchema.safeParse({ name: { ar: 'robot' } }).success).toBe(false);
  });

  it('gives a language to the owner once they change it, and no other', () => {
    const before = { en: 'Fries', ar: 'بطاطا', fr: 'Frites' };
    expect(marksAfterEdit(META, 'name', [before], [{ ...before, ar: 'بطاطا مقلية' }])).toEqual({
      name: { fr: 'machine' },
    });
    // The language was taken away.
    expect(marksAfterEdit(META, 'name', [before], [{ en: 'Fries', ar: 'بطاطا' }])).toEqual({
      name: { ar: 'machine' },
    });
    expect(marksAfterEdit(META, 'name', [before], [null])).toEqual({ name: {} });
  });

  it('keeps a list’s mark while one of its names is as the machine left it', () => {
    const meta: TranslationMeta = { ingredients: { ar: 'machine' } };
    const list = [
      { en: 'Lemon', ar: 'ليمون' },
      { en: 'Mint', ar: 'نعنع' },
    ];
    expect(
      marksAfterEdit(meta, 'ingredients', list, [{ en: 'Lemon', ar: 'حامض' }, list[1]!]),
    ).toEqual({ ingredients: { ar: 'machine' } });
    expect(marksAfterEdit(meta, 'ingredients', list, [{ en: 'Lemon', ar: 'حامض' }])).toEqual({
      ingredients: {},
    });
  });
});
