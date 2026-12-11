import { describe, expect, it } from 'vitest';

import { restaurantName } from './restaurant-name';

const restaurant = (name: Partial<Record<string, string>>, defaultLocale = 'ar') => ({
  name,
  defaultLocale,
  slug: 'beit-tayta',
});

describe('restaurantName', () => {
  it("prefers the reader's language, then the restaurant's default, then any", () => {
    const both = restaurant({ en: 'Beit Tayta', ar: 'بيت تيتا' });
    expect(restaurantName(both, 'en')).toBe('Beit Tayta');
    expect(restaurantName(both, 'ar')).toBe('بيت تيتا');
    expect(restaurantName(both, 'fr')).toBe('بيت تيتا');
    expect(restaurantName(restaurant({ fr: 'Chez Tayta' }), 'en')).toBe('Chez Tayta');
  });

  it('falls back to the slug when no name is usable', () => {
    expect(restaurantName(restaurant({}), 'en')).toBe('beit-tayta');
    expect(restaurantName(restaurant({ en: '  ' }, 'en'), 'en')).toBe('beit-tayta');
  });
});
