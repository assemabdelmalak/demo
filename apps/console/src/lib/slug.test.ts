import { describe, expect, it } from 'vitest';

import { restaurantSlugSchema } from '@radd/shared/dto';

import { normalizeSlug, suggestSlug } from './slug';

describe('suggestSlug', () => {
  it('turns a Latin name into a web address the API accepts', () => {
    expect(suggestSlug('Beit Tayta')).toBe('beit-tayta');
    expect(suggestSlug('  Café  Liza & Co.  ')).toBe('cafe-liza-co');
    expect(suggestSlug("Em Sherif's — Ashrafieh")).toBe('em-sherif-s-ashrafieh');
    expect(suggestSlug('Ñandú 24/7')).toBe('nandu-24-7');
  });

  it('suggests nothing for names without enough Latin letters or digits', () => {
    expect(suggestSlug('بيت تيتا')).toBe('');
    expect(suggestSlug('ab')).toBe('');
    expect(suggestSlug('!!!')).toBe('');
  });

  it('cuts long names at 48 characters without a trailing hyphen', () => {
    const slug = suggestSlug(`${'a'.repeat(47)} b c d`);
    expect(slug).toBe('a'.repeat(47));
    expect(suggestSlug('word '.repeat(20)).length).toBeLessThanOrEqual(48);
  });

  it('only ever suggests something the shared schema accepts', () => {
    for (const name of ['Beit Tayta', 'Café', 'x'.repeat(200), 'A-B', '  Zaatar w Zeit 2 ']) {
      const slug = suggestSlug(name);
      if (slug) expect(restaurantSlugSchema.parse(slug), name).toBe(slug);
    }
  });
});

describe('normalizeSlug', () => {
  it('trims and lower-cases as the API does', () => {
    expect(normalizeSlug(' Beit-Tayta ')).toBe('beit-tayta');
  });
});
