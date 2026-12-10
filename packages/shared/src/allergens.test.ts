import { describe, expect, it } from 'vitest';

import {
  allAllergensSet,
  ALLERGEN_NAMES,
  allergenBasisCanonical,
  type AllergenBasisInput,
  allergenConfirmationStands,
  allergenName,
  type AllergenRowState,
  canonicalJson,
} from './allergens.js';
import { ALLERGEN_CODES } from './enums.js';
import { LOCALES } from './i18n.js';
import { allergenBasisHash } from './node.js';

const basis = (): AllergenBasisInput => ({
  description: { en: 'Chickpeas, tahini, lemon', ar: 'حمص وطحينة وليمون' },
  ingredients: [
    { name: { en: 'Chickpeas' }, isKey: true, isRemovable: false },
    { name: { en: 'Tahini' }, isKey: true, isRemovable: false },
    { name: { en: 'Parsley' }, isKey: false, isRemovable: true },
  ],
  modifierGroups: [
    {
      id: '019b78c9-0000-7000-8000-000000000002',
      options: [
        { id: '019b78c9-0000-7000-8000-00000000000b', addsAllergens: ['milk'] },
        { id: '019b78c9-0000-7000-8000-00000000000a', addsAllergens: ['sesame', 'gluten'] },
      ],
    },
    { id: '019b78c9-0000-7000-8000-000000000001', options: [] },
  ],
  allergens: ALLERGEN_CODES.map((allergen) => ({
    allergen,
    status: allergen === 'sesame' ? 'contains' : 'free',
    notes: allergen === 'sesame' ? { en: 'Tahini is sesame paste' } : null,
  })),
});

describe('ALLERGEN_NAMES', () => {
  it('names all 14 allergens in every language, as ALLERGEN_SAFETY §1 does', () => {
    expect(Object.keys(ALLERGEN_NAMES).sort()).toEqual([...ALLERGEN_CODES].sort());
    for (const code of ALLERGEN_CODES) {
      for (const locale of LOCALES) expect(allergenName(code, locale).trim()).not.toBe('');
    }
    // Spot checks against the table, one per language.
    expect(allergenName('gluten', 'en')).toBe('Cereals containing gluten');
    expect(allergenName('peanuts', 'ar')).toBe('الفول السوداني (فستق العبيد)');
    expect(allergenName('tree_nuts', 'fr')).toBe('Fruits à coque');
    expect(allergenName('soybeans', 'en')).toBe('Soy');
  });
});

describe('canonicalJson', () => {
  it('sorts object keys at every depth and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,1]},"b":1}',
    );
    expect(canonicalJson({ en: 'x', ar: 'y' })).toBe(canonicalJson({ ar: 'y', en: 'x' }));
  });
});

describe('allergenBasisHash', () => {
  const hash = (input: AllergenBasisInput) => allergenBasisHash(input);

  it('is a SHA-256 in hex of the canonical form', () => {
    expect(hash(basis())).toMatch(/^[0-9a-f]{64}$/);
    expect(allergenBasisCanonical(basis())).toContain('"format":1');
  });

  it('does not depend on key, group, option, allergen or option-allergen order', () => {
    const shuffled = basis();
    const reordered: AllergenBasisInput = {
      ...shuffled,
      description: { ar: 'حمص وطحينة وليمون', en: 'Chickpeas, tahini, lemon' },
      modifierGroups: [...shuffled.modifierGroups].reverse().map((group) => ({
        ...group,
        options: [...group.options]
          .reverse()
          .map((option) => ({ ...option, addsAllergens: [...option.addsAllergens].reverse() })),
      })),
      allergens: [...shuffled.allergens].reverse(),
    };
    expect(hash(reordered)).toBe(hash(basis()));
  });

  it('treats a missing language and an empty one alike', () => {
    const withEmpty = {
      ...basis(),
      description: { en: 'Chickpeas, tahini, lemon', ar: 'حمص وطحينة وليمون', fr: '' },
    };
    expect(hash(withEmpty)).toBe(hash(basis()));
    expect(hash({ ...basis(), description: {} })).toBe(hash({ ...basis(), description: null }));
  });

  // Each change ALLERGEN_SAFETY §3.5 says invalidates a confirmation changes the fingerprint.
  it.each<[string, (input: AllergenBasisInput) => AllergenBasisInput]>([
    [
      'a description in any language',
      (b) => ({ ...b, description: { ...b.description, ar: 'حمص' } }),
    ],
    ['a description removed', (b) => ({ ...b, description: null })],
    ['the ingredient order', (b) => ({ ...b, ingredients: [...b.ingredients].reverse() })],
    ['an ingredient removed', (b) => ({ ...b, ingredients: b.ingredients.slice(1) })],
    [
      "an ingredient's flags",
      (b) => ({
        ...b,
        ingredients: b.ingredients.map((i, n) => (n === 0 ? { ...i, isRemovable: true } : i)),
      }),
    ],
    ['a group detached', (b) => ({ ...b, modifierGroups: b.modifierGroups.slice(1) })],
    [
      "an option's allergens",
      (b) => ({
        ...b,
        modifierGroups: b.modifierGroups.map((g) => ({
          ...g,
          options: g.options.map((o) => ({ ...o, addsAllergens: [...o.addsAllergens, 'eggs'] })),
        })),
      }),
    ],
    [
      'an option deleted',
      (b) => ({
        ...b,
        modifierGroups: b.modifierGroups.map((g) => ({ ...g, options: g.options.slice(1) })),
      }),
    ],
    [
      'a status',
      (b) => ({
        ...b,
        allergens: b.allergens.map((a) =>
          a.allergen === 'milk' ? { ...a, status: 'may_contain' as const } : a,
        ),
      }),
    ],
    [
      'an owner note',
      (b) => ({
        ...b,
        allergens: b.allergens.map((a) =>
          a.allergen === 'sesame' ? { ...a, notes: { en: 'Sesame paste' } } : a,
        ),
      }),
    ],
  ])('changes with %s', (_what, change) => {
    expect(hash(change(basis()))).not.toBe(hash(basis()));
  });

  it('gives the same answer for the same option allergen listed twice', () => {
    const doubled = basis();
    const twice: AllergenBasisInput = {
      ...doubled,
      modifierGroups: doubled.modifierGroups.map((g) => ({
        ...g,
        options: g.options.map((o) => ({
          ...o,
          addsAllergens: [...o.addsAllergens, ...o.addsAllergens],
        })),
      })),
    };
    expect(hash(twice)).toBe(hash(basis()));
  });
});

describe('allAllergensSet (ALLERGEN_SAFETY §3.3)', () => {
  const at = '2026-12-09T10:00:00.000Z';
  const rows = (set: (code: string) => string | null): AllergenRowState[] =>
    ALLERGEN_CODES.map((allergen) => ({ allergen, statusSetAt: set(allergen), confirmedAt: null }));

  it('is true only when every one of the 14 was chosen, an explicit unknown included', () => {
    expect(allAllergensSet(rows(() => at))).toBe(true);
    expect(allAllergensSet(rows((code) => (code === 'lupin' ? null : at)))).toBe(false);
    expect(allAllergensSet(rows(() => null))).toBe(false);
  });

  it('is false with a row missing or one allergen twice', () => {
    const all = rows(() => at);
    expect(allAllergensSet(all.slice(1))).toBe(false);
    const twice = [...all.slice(1), { ...all[1], allergen: 'eggs' as const, confirmedAt: null }];
    expect(twice).toHaveLength(14);
    expect(allAllergensSet(twice as AllergenRowState[])).toBe(false);
  });
});

describe('allergenConfirmationStands (ADR-039)', () => {
  const at = new Date('2026-12-09T10:00:00.000Z');
  const hashValue = 'a'.repeat(64);
  const dish = () => ({
    confirmedAt: at,
    needsReview: false,
    storedHash: hashValue,
    currentHash: hashValue,
    rows: ALLERGEN_CODES.map((allergen): AllergenRowState => ({
      allergen,
      statusSetAt: at,
      confirmedAt: at,
    })),
  });

  it('stands when confirmed, not flagged, all 14 rows confirmed and the fingerprint matches', () => {
    expect(allergenConfirmationStands(dish())).toBe(true);
    // Dates read back as text count the same.
    const text = dish();
    expect(
      allergenConfirmationStands({
        ...text,
        confirmedAt: at.toISOString(),
        rows: text.rows.map((row) => ({ ...row, confirmedAt: at.toISOString() })),
      }),
    ).toBe(true);
  });

  it.each<[string, (d: ReturnType<typeof dish>) => ReturnType<typeof dish>]>([
    ['never confirmed', (d) => ({ ...d, confirmedAt: null as unknown as Date })],
    ['flagged for review', (d) => ({ ...d, needsReview: true })],
    ['without a stored fingerprint', (d) => ({ ...d, storedHash: null as unknown as string })],
    ['when the dish changed since', (d) => ({ ...d, currentHash: 'b'.repeat(64) })],
    ['with fewer than 14 rows', (d) => ({ ...d, rows: d.rows.slice(1) })],
    [
      'with one row not confirmed',
      (d) => ({
        ...d,
        rows: d.rows.map((row) =>
          row.allergen === 'sesame' ? { ...row, confirmedAt: null } : row,
        ),
      }),
    ],
    [
      'with one row never chosen',
      (d) => ({
        ...d,
        rows: d.rows.map((row) => (row.allergen === 'milk' ? { ...row, statusSetAt: null } : row)),
      }),
    ],
    [
      'with one allergen twice and another missing',
      (d) => ({
        ...d,
        rows: d.rows.map((row) =>
          row.allergen === 'lupin' ? { ...row, allergen: 'milk' as const } : row,
        ),
      }),
    ],
  ])('does not stand %s', (_what, change) => {
    expect(allergenConfirmationStands(change(dish()))).toBe(false);
  });
});
