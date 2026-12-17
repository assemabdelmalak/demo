import { describe, expect, it } from 'vitest';

import { ALLERGEN_CODES, type AllergenCode, type AllergenStatus } from '../enums.js';
import { buildAiContext, estimateAiContextTokens } from './ai-context.js';
import { diffSnapshots } from './diff.js';
import {
  buildMenuSnapshot,
  menuSnapshotContentSchema,
  menuSnapshotSchema,
  publishedAllergens,
  snapshotContent,
  type SnapshotDraft,
  type SnapshotDraftGroup,
  type SnapshotDraftItem,
  snapshotItemsInOrder,
  snapshotMenuLayout,
  versionedSnapshot,
} from './snapshot.js';
import { snapshotStats } from './stats.js';

const CONFIRMED_AT = new Date('2026-10-12T09:30:00Z');
const SET_AT = new Date('2026-10-12T09:00:00Z');
const uuid = (n: number) => `0199f2a4-5b6c-7d8e-9f01-${String(n).padStart(12, '0')}`;

const CAT_COLD = uuid(1);
const CAT_HIDDEN = uuid(2);
const CAT_GRILL = uuid(3);
const CAT_EMPTY = uuid(4);
const GROUP_PROTEIN = uuid(50);
const GROUP_SIDE = uuid(51);
const GROUP_UNUSED = uuid(52);

/** A standing confirmation: all 14 chosen and confirmed, fingerprint unchanged. */
function confirmed(statuses: Partial<Record<AllergenCode, AllergenStatus>> = {}) {
  return {
    confirmedAt: CONFIRMED_AT,
    needsReview: false,
    storedHash: 'h1',
    currentHash: 'h1',
    rows: ALLERGEN_CODES.map((allergen) => ({
      allergen,
      status: statuses[allergen] ?? 'free',
      statusSetAt: SET_AT,
      confirmedAt: CONFIRMED_AT,
      notes: allergen === 'sesame' ? { en: 'Tahini in the dip', ar: 'طحينة' } : null,
    })),
  };
}

function item(id: number, overrides: Partial<SnapshotDraftItem> = {}): SnapshotDraftItem {
  return {
    id: uuid(id),
    categoryId: CAT_COLD,
    name: { en: `Dish ${String(id)}`, ar: `طبق ${String(id)}` },
    description: { en: 'A gluten-free classic', ar: '' },
    basePriceMinor: 500,
    image: null,
    isVisible: true,
    availabilitySchedule: null,
    spiceLevel: 0,
    calories: null,
    dietTags: ['vegan'],
    itemTags: [],
    variants: [],
    ingredients: [
      {
        id: uuid(id * 100 + 1),
        name: { en: 'chickpeas', ar: 'حمص' },
        isKey: true,
        isRemovable: false,
      },
      {
        id: uuid(id * 100 + 2),
        name: { en: 'onions', ar: 'بصل' },
        isKey: false,
        isRemovable: true,
      },
    ],
    modifierGroupIds: [],
    allergens: confirmed({ sesame: 'contains', gluten: 'may_contain' }),
    ...overrides,
  };
}

function group(id: string, overrides: Partial<SnapshotDraftGroup> = {}): SnapshotDraftGroup {
  return {
    id,
    name: { en: `Group ${id.slice(-2)}` },
    minSelect: 0,
    maxSelect: 1,
    options: [
      {
        id: `${id.slice(0, -4)}0a01`,
        name: { en: 'Halloumi' },
        priceDeltaMinor: 250,
        isDefault: false,
        addsAllergens: ['milk', 'gluten', 'milk'],
        addsAllergensConfirmedAt: CONFIRMED_AT,
      },
      {
        id: `${id.slice(0, -4)}0a02`,
        name: { en: 'Chicken' },
        priceDeltaMinor: 300,
        isDefault: true,
        addsAllergens: ['eggs'],
        addsAllergensConfirmedAt: null,
      },
    ],
    ...overrides,
  };
}

function draft(overrides: Partial<SnapshotDraft> = {}): SnapshotDraft {
  return {
    restaurant: {
      id: uuid(900),
      slug: 'beit-tayta',
      name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
      description: null,
      address: null,
      city: 'Beirut',
      phone: null,
      whatsappNumber: null,
      instagramHandle: null,
      logo: null,
      cover: null,
      theme: { preset: 'zaatar' },
      menuLayout: 'list',
      timezone: 'Asia/Beirut',
      enabledLocales: ['en', 'ar'],
      defaultLocale: 'en',
      baseCurrency: 'USD',
      showSecondaryCurrency: true,
      lbpRoundingStep: 5000,
      lbpRoundingMode: 'nearest',
      taxRateBps: 1100,
      taxInclusive: true,
      taxAppliesToService: true,
      serviceChargeBps: 1000,
      serviceChargeLabel: { en: 'Service' },
      orderingMode: 'diner_with_approval',
      groupOrderingEnabled: true,
      openingHours: [],
    },
    categories: [
      {
        id: CAT_COLD,
        name: { en: 'Cold mezze', ar: 'مازة باردة' },
        description: null,
        isVisible: true,
        availabilitySchedule: null,
      },
      {
        id: CAT_HIDDEN,
        name: { en: 'Secret', ar: 'سر' },
        description: null,
        isVisible: false,
        availabilitySchedule: null,
      },
      {
        id: CAT_GRILL,
        name: { en: 'Grills' },
        description: null,
        isVisible: true,
        availabilitySchedule: null,
      },
      {
        id: CAT_EMPTY,
        name: { en: 'Soon', ar: 'قريبًا' },
        description: null,
        isVisible: true,
        availabilitySchedule: null,
      },
    ],
    items: [
      item(1),
      item(2, { isVisible: false }),
      item(3, { categoryId: CAT_HIDDEN }),
      item(4, { modifierGroupIds: [GROUP_SIDE, GROUP_PROTEIN] }),
      item(5, {
        categoryId: CAT_GRILL,
        name: { en: 'Taouk' },
        modifierGroupIds: [GROUP_PROTEIN, uuid(999)],
        variants: [
          { id: uuid(501), name: { en: 'Small' }, priceMinor: 900, isDefault: false },
          { id: uuid(502), name: { en: 'Large' }, priceMinor: 1200, isDefault: true },
        ],
        allergens: { ...confirmed(), confirmedAt: null, storedHash: null },
      }),
    ],
    modifierGroups: [group(GROUP_PROTEIN), group(GROUP_SIDE), group(GROUP_UNUSED)],
    faq: [{ question: { en: 'Parking?' }, answer: { en: 'Valet after 7pm' } }],
    ...overrides,
  };
}

describe('published allergens (ADR-039 snapshot rule)', () => {
  const statusesOf = (allergens: SnapshotDraftItem['allergens']) =>
    new Set(Object.values(publishedAllergens(allergens).statuses));

  it('publishes the statuses, notes and date of a standing confirmation', () => {
    const published = publishedAllergens(confirmed({ sesame: 'contains', gluten: 'may_contain' }));
    expect(published.confirmedAt).toBe('2026-10-12T09:30:00.000Z');
    expect(published.statuses.sesame).toBe('contains');
    expect(published.statuses.gluten).toBe('may_contain');
    expect(published.statuses.milk).toBe('free');
    expect(Object.keys(published.statuses)).toEqual([...ALLERGEN_CODES]);
    expect(published.notes).toEqual({ sesame: { en: 'Tahini in the dip', ar: 'طحينة' } });
  });

  it.each([
    ['the fingerprint changed', { currentHash: 'h2' }],
    ['no fingerprint was stored', { storedHash: null }],
    ['the dish is flagged for review', { needsReview: true }],
    ['the dish was never confirmed', { confirmedAt: null }],
    ['fewer than 14 rows exist', { rows: confirmed().rows.slice(0, 13) }],
    [
      'one row is not confirmed',
      { rows: confirmed().rows.map((row, i) => (i === 3 ? { ...row, confirmedAt: null } : row)) },
    ],
    [
      'one row was never chosen',
      { rows: confirmed().rows.map((row, i) => (i === 5 ? { ...row, statusSetAt: null } : row)) },
    ],
  ])('publishes all 14 as unknown, with no notes, when %s', (_case, change) => {
    const allergens = { ...confirmed({ sesame: 'contains' }), ...change };
    const published = publishedAllergens(allergens);
    expect(statusesOf(allergens)).toEqual(new Set(['unknown']));
    expect(Object.keys(published.statuses)).toHaveLength(14);
    expect(published.notes).toEqual({});
    expect(published.confirmedAt).toBeNull();
  });
});

describe('the snapshot builder', () => {
  const snapshot = buildMenuSnapshot(draft());

  it('matches the published schema', () => {
    expect(menuSnapshotContentSchema.parse(snapshot)).toEqual(snapshot);
    expect(menuSnapshotSchema.parse(versionedSnapshot(snapshot, 3, CONFIRMED_AT)).version).toBe(3);
  });

  it('leaves out hidden dishes, hidden categories and categories with nothing to show', () => {
    expect(snapshot.categories.map((category) => category.id)).toEqual([CAT_COLD, CAT_GRILL]);
    expect(Object.keys(snapshot.items).sort()).toEqual([uuid(1), uuid(4), uuid(5)].sort());
    expect(snapshot.categories[0]?.itemIds).toEqual([uuid(1), uuid(4)]);
  });

  it('numbers dishes D1…Dn in menu order and groups G1…Gn in the order first used', () => {
    expect(snapshotItemsInOrder(snapshot).map((dish) => dish.token)).toEqual(['D1', 'D2', 'D3']);
    expect(snapshot.modifierGroups[GROUP_SIDE]?.token).toBe('G1');
    expect(snapshot.modifierGroups[GROUP_PROTEIN]?.token).toBe('G2');
    expect(snapshot.modifierGroups[GROUP_UNUSED]).toBeUndefined();
    // A group that no longer exists is dropped from the dish too.
    expect(snapshot.items[uuid(5)]?.modifierGroupIds).toEqual([GROUP_PROTEIN]);
  });

  it("publishes an option's allergens only once they are confirmed (AS §3.7)", () => {
    const [halloumi, chicken] = snapshot.modifierGroups[GROUP_PROTEIN]?.options ?? [];
    expect(halloumi).toMatchObject({ addsAllergens: ['gluten', 'milk'], addsConfirmed: true });
    expect(chicken).toMatchObject({ addsAllergens: [], addsConfirmed: false, default: true });
  });

  it('applies the allergen rule per dish', () => {
    expect(snapshot.items[uuid(1)]?.allergens.statuses.sesame).toBe('contains');
    expect(new Set(Object.values(snapshot.items[uuid(5)]?.allergens.statuses ?? {}))).toEqual(
      new Set(['unknown']),
    );
  });

  it('never carries suggestions or what only the owner works with', () => {
    const json = JSON.stringify(snapshot);
    expect(json).not.toMatch(/suggest/i);
    expect(json).not.toMatch(/kitchenStation|position|contentVersion|isVisible|isAvailable/);
    expect(json).not.toMatch(/lbpRate|aiAssistant/);
  });

  it('drops empty languages, so a stored "" and a missing language publish alike', () => {
    expect(snapshot.items[uuid(1)]?.description).toEqual({ en: 'A gluten-free classic' });
    const blank = buildMenuSnapshot(
      draft({ items: [item(1, { description: { en: 'A gluten-free classic' } })] }),
    );
    expect(blank.items[uuid(1)]?.description).toEqual(snapshot.items[uuid(1)]?.description);
  });

  it('round-trips the content of a stored version', () => {
    expect(snapshotContent(versionedSnapshot(snapshot, 7, CONFIRMED_AT))).toEqual(snapshot);
  });
});

describe('the menu layout in the snapshot (ADR-050)', () => {
  const withLayout = (menuLayout: string) => {
    const base = draft();
    return buildMenuSnapshot({ ...base, restaurant: { ...base.restaurant, menuLayout } });
  };

  it('leaves the default out, so a one-list menu publishes exactly what it did before', () => {
    const list = withLayout('list');
    expect('menuLayout' in list.restaurant).toBe(false);
    expect(snapshotMenuLayout(list)).toBe('list');
  });

  it('publishes one category at a time when the owner chose it', () => {
    const category = withLayout('category');
    expect(category.restaurant.menuLayout).toBe('category');
    expect(snapshotMenuLayout(category)).toBe('category');
    expect(menuSnapshotContentSchema.parse(category)).toEqual(category);
  });

  it('publishes anything it does not know as one list', () => {
    expect(snapshotMenuLayout(withLayout('carousel'))).toBe('list');
  });

  it('reads a version stored before the setting existed as one list', () => {
    const stored = JSON.parse(
      JSON.stringify(versionedSnapshot(buildMenuSnapshot(draft()), 1, CONFIRMED_AT)),
    ) as Record<string, unknown>;
    const parsed = menuSnapshotSchema.parse(stored);
    expect(parsed.restaurant.menuLayout).toBeUndefined();
    expect(snapshotMenuLayout(parsed)).toBe('list');
  });

  it('refuses a stored layout it does not know', () => {
    const stored = versionedSnapshot(withLayout('category'), 2, CONFIRMED_AT);
    const bad = { ...stored, restaurant: { ...stored.restaurant, menuLayout: 'carousel' } };
    expect(menuSnapshotSchema.safeParse(bad).success).toBe(false);
  });
});

describe('the AI context (AI §B4)', () => {
  const context = buildAiContext(buildMenuSnapshot(draft()));

  it('lists the restaurant, categories, dishes by token, options and the FAQ', () => {
    expect(context).toContain('RESTAURANT: Beit Tayta · بيت تيتا · Beirut · currency USD');
    expect(context).toContain('CATEGORIES: C1 Cold mezze · مازة باردة | C2 Grills');
    expect(context).toContain(
      'D1 | Dish 1 · طبق 1 | C1 | $5.00 | vegan | 0 | chickpeas | removable: onions | via tool',
    );
    expect(context).toContain('D3 | Taouk | C2 | Small $9.00 / Large $12.00');
    expect(context).toContain('G2 Group 50 (choose ≤1): Halloumi +$2.50, Chicken +$3.00');
    expect(context).toContain('FAQ (owner-provided facts): Parking?: Valet after 7pm');
  });

  it('holds no allergen fact: no statuses, no notes, no descriptions', () => {
    expect(context).not.toMatch(
      /\b(contains|may[ _]contain|free|unknown|not present|confirmed)\b/i,
    );
    expect(context).not.toMatch(/sesame|tahini in the dip|gluten-free/i);
    for (const code of ALLERGEN_CODES) expect(context).not.toContain(code);
  });

  it('words the "free" price tag and the pork diet tag so they cannot read as allergen claims', () => {
    const text = buildAiContext(
      buildMenuSnapshot(
        draft({ items: [item(1, { itemTags: ['free'], dietTags: ['contains_pork'] })] }),
      ),
    );
    expect(text).toContain('| pork, no charge |');
    expect(text).not.toMatch(/\bfree\b|\bcontains\b/);
  });

  it('estimates its size until P6 counts tokens', () => {
    expect(estimateAiContextTokens('x'.repeat(300))).toBe(100);
  });
});

describe('the diff between versions', () => {
  const v1 = buildMenuSnapshot(draft());

  it('lists every dish as added on the first publish', () => {
    expect(diffSnapshots(null, v1).added.map((entry) => entry.id)).toEqual([
      uuid(1),
      uuid(4),
      uuid(5),
    ]);
  });

  it('finds added and removed dishes and changed prices, sizes included', () => {
    const v2 = buildMenuSnapshot(
      draft({
        items: [
          item(1, { basePriceMinor: 650 }),
          item(6),
          item(5, {
            categoryId: CAT_GRILL,
            name: { en: 'Taouk' },
            variants: [
              { id: uuid(501), name: { en: 'Small' }, priceMinor: 900, isDefault: false },
              { id: uuid(502), name: { en: 'Large' }, priceMinor: 1300, isDefault: true },
            ],
          }),
        ],
      }),
    );
    const diff = diffSnapshots(v1, v2);
    expect(diff.added.map((entry) => entry.id)).toEqual([uuid(6)]);
    expect(diff.removed.map((entry) => entry.id)).toEqual([uuid(4)]);
    expect(diff.priceChanges).toEqual([
      {
        id: uuid(1),
        name: { en: 'Dish 1', ar: 'طبق 1' },
        variantId: null,
        variantName: null,
        from: 500,
        to: 650,
      },
      {
        id: uuid(5),
        name: { en: 'Taouk' },
        variantId: uuid(502),
        variantName: { en: 'Large' },
        from: 1200,
        to: 1300,
      },
    ]);
  });

  it('names a new menu layout, both ways, and nothing on the first publish', () => {
    const base = draft();
    const category = buildMenuSnapshot({
      ...base,
      restaurant: { ...base.restaurant, menuLayout: 'category' },
    });
    expect(diffSnapshots(v1, category).layout).toEqual({ from: 'list', to: 'category' });
    expect(diffSnapshots(category, v1).layout).toEqual({ from: 'category', to: 'list' });
    expect(diffSnapshots(category, category).layout).toBeNull();
    expect(diffSnapshots(null, category).layout).toBeNull();
  });

  it('is empty when nothing a diner sees changed', () => {
    expect(diffSnapshots(v1, buildMenuSnapshot(draft()))).toEqual({
      layout: null,
      added: [],
      removed: [],
      priceChanges: [],
    });
  });
});

describe('the publish stats (AS §3.9)', () => {
  it('counts dishes, categories, unconfirmed allergens and missing names', () => {
    expect(snapshotStats(buildMenuSnapshot(draft()))).toEqual({
      items: 3,
      categories: 2,
      unconfirmedAllergenItems: 1,
      // "Taouk" and "Grills" have no Arabic name.
      missingTranslations: 2,
    });
  });
});
