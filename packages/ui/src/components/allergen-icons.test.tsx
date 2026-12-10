import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ALLERGEN_CODES, ALLERGEN_STATUSES } from '@radd/shared';

import {
  ALLERGEN_ICONS,
  ALLERGEN_STATUS_ICONS,
  ALLERGEN_STATUS_TONE,
  AllergenIcon,
  AllergenStatusIcon,
} from './allergen-icons.js';

describe('allergen icons (ALLERGEN_SAFETY §1)', () => {
  it('draws every one of the 14 allergens with its own icon', () => {
    expect(Object.keys(ALLERGEN_ICONS).sort()).toEqual([...ALLERGEN_CODES].sort());
    expect(new Set(Object.values(ALLERGEN_ICONS)).size).toBe(ALLERGEN_CODES.length);
  });

  it.each(ALLERGEN_CODES)('%s is a decorative 24 px stroke drawing', (allergen) => {
    const html = renderToStaticMarkup(<AllergenIcon allergen={allergen} className="size-5" />);
    expect(html).toMatch(/^<svg /);
    expect(html).toContain('viewBox="0 0 24 24"');
    // Its name is always written beside it, so screen readers skip the drawing.
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain(`data-allergen="${allergen}"`);
    expect(html).toContain('class="lucide');
    expect(html).toContain('size-5');
    expect(html).toMatch(/<(path|circle|rect)/);
  });
});

describe('allergen status icons', () => {
  it('gives each status its own shape and colour, so none rests on colour alone', () => {
    expect(Object.keys(ALLERGEN_STATUS_ICONS).sort()).toEqual([...ALLERGEN_STATUSES].sort());
    expect(new Set(Object.values(ALLERGEN_STATUS_ICONS)).size).toBe(ALLERGEN_STATUSES.length);
    expect(new Set(Object.values(ALLERGEN_STATUS_TONE)).size).toBe(ALLERGEN_STATUSES.length);
  });

  it('colours the icon unless asked to keep the text colour', () => {
    const toned = renderToStaticMarkup(<AllergenStatusIcon status="contains" />);
    expect(toned).toContain('text-allergen-contains');
    expect(toned).toContain('data-status="contains"');
    expect(toned).toContain('aria-hidden="true"');
    const plain = renderToStaticMarkup(<AllergenStatusIcon status="free" tone={false} />);
    expect(plain).not.toContain('text-allergen-free');
  });
});
