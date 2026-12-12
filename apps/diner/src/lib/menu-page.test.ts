import { describe, expect, it } from 'vitest';

import {
  categoryHref,
  chosenCategoryId,
  languageOptions,
  menuPageView,
  pickActiveSection,
} from './menu-page';

const MEZZE = '0199f2a4-0000-7000-8000-000000000001';
const GRILLS = '0199f2a4-0000-7000-8000-000000000002';
const SWEETS = '0199f2a4-0000-7000-8000-000000000003';
const sections = [
  { id: MEZZE, name: 'Mezze' },
  { id: GRILLS, name: 'Grills' },
  { id: SWEETS, name: 'Sweets' },
];

describe('menuPageView (ADR-050)', () => {
  it('shows every category in one list, the first one underlined', () => {
    const view = menuPageView(sections, 'list', undefined);
    expect(view).toEqual({ layout: 'list', activeId: MEZZE, shown: sections });
  });

  it('ignores the address in one list: every category still shows', () => {
    const view = menuPageView(sections, 'list', GRILLS);
    expect(view.activeId).toBe(MEZZE);
    expect(view.shown).toHaveLength(3);
  });

  it('shows the chosen category alone, one category at a time', () => {
    const view = menuPageView(sections, 'category', GRILLS);
    expect(view).toEqual({ layout: 'category', activeId: GRILLS, shown: [sections[1]] });
  });

  it('opens the first category when the address names none', () => {
    expect(menuPageView(sections, 'category', undefined).shown).toEqual([sections[0]]);
  });

  it('opens the first category being served when the address names none (P3-T02.c)', () => {
    const closed = new Set([MEZZE]);
    expect(menuPageView(sections, 'category', undefined, closed).activeId).toBe(GRILLS);
    expect(menuPageView(sections, 'category', 'unknown', closed).activeId).toBe(GRILLS);
    // Every one closed: the first, with its hours.
    const all = new Set([MEZZE, GRILLS, SWEETS]);
    expect(menuPageView(sections, 'category', undefined, all).activeId).toBe(MEZZE);
  });

  it('opens a closed category the address names, and ignores closing in one list', () => {
    const closed = new Set([MEZZE]);
    expect(menuPageView(sections, 'category', MEZZE, closed).activeId).toBe(MEZZE);
    const list = menuPageView(sections, 'list', undefined, closed);
    expect(list.activeId).toBe(MEZZE);
    expect(list.shown).toHaveLength(3);
  });

  it('opens the first category for a category the menu no longer has, never an error', () => {
    for (const requested of ['not-a-category', '', '0199f2a4-0000-7000-8000-00000000ffff']) {
      expect(menuPageView(sections, 'category', requested).activeId).toBe(MEZZE);
    }
  });

  it('takes the first value when the address repeats it', () => {
    expect(chosenCategoryId([MEZZE, GRILLS], [GRILLS, MEZZE])).toBe(GRILLS);
  });

  it('copes with an empty menu', () => {
    expect(menuPageView([], 'category', GRILLS)).toEqual({
      layout: 'category',
      activeId: null,
      shown: [],
    });
    expect(menuPageView([], 'list', undefined).activeId).toBeNull();
  });
});

describe('categoryHref', () => {
  it('jumps within the page in one list', () => {
    expect(categoryHref('list', MEZZE, '/r/beit-tayta')).toBe(`#category-${MEZZE}`);
  });

  it("puts the category in the address one category at a time, keeping the page's path", () => {
    expect(categoryHref('category', MEZZE, '/r/beit-tayta')).toBe(`/r/beit-tayta?c=${MEZZE}`);
    expect(categoryHref('category', MEZZE, '/t/Ab3dEf')).toBe(`/t/Ab3dEf?c=${MEZZE}`);
  });
});

describe('pickActiveSection (scroll-spy)', () => {
  const at = (mezze: number, grills: number, sweets: number) => [
    { id: MEZZE, top: mezze },
    { id: GRILLS, top: grills },
    { id: SWEETS, top: sweets },
  ];

  it('underlines the first category above the first section, at the top of the page', () => {
    expect(pickActiveSection(at(380, 900, 1500), 70, false)).toBe(MEZZE);
  });

  it('underlines the last category that starts above the line under the tabs', () => {
    expect(pickActiveSection(at(-800, 64, 700), 70, false)).toBe(GRILLS);
    expect(pickActiveSection(at(-800, -200, 71), 70, false)).toBe(GRILLS);
    expect(pickActiveSection(at(-1400, -800, 70), 70, false)).toBe(SWEETS);
  });

  it('underlines the last category at the end of the page, however short it is', () => {
    expect(pickActiveSection(at(-900, -300, 400), 70, true)).toBe(SWEETS);
  });

  it('has nothing to underline with no category', () => {
    expect(pickActiveSection([], 70, false)).toBeNull();
    expect(pickActiveSection([], 70, true)).toBeNull();
  });
});

describe('languageOptions (UX §6.1)', () => {
  it("offers the restaurant's interface languages in the switch's order", () => {
    expect(languageOptions(['ar', 'en'], 'en')).toEqual(['en', 'ar']);
  });

  it('leaves out French, which has no interface yet', () => {
    expect(languageOptions(['en', 'fr'], 'en')).toEqual(['en']);
  });

  it('keeps the language the page is in, so a diner can always switch back', () => {
    expect(languageOptions(['en'], 'ar')).toEqual(['en', 'ar']);
    expect(languageOptions(['ar'], 'en')).toEqual(['en', 'ar']);
  });
});
