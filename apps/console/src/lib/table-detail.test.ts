import { describe, expect, it } from 'vitest';

import {
  concernsSession,
  type DetailLine,
  type DetailPerson,
  isLive,
  lineTone,
  partMinor,
  personColumns,
  pickerCategories,
  pickerCheck,
  pickerChoices,
  type StaffMenu,
  voidNeeds,
} from './table-detail';

const ID = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

function person(n: number, name: string, changes: Partial<DetailPerson> = {}): DetailPerson {
  return {
    id: ID(n),
    displayName: name,
    color: '#0b7285',
    emoji: null,
    role: 'guest',
    status: 'active',
    isReady: false,
    locale: 'en',
    joinedAt: '2026-12-19T10:00:00.000Z',
    addedByStaff: false,
    ...changes,
  };
}

function line(n: number, owner: number, changes: Partial<DetailLine> = {}): DetailLine {
  return {
    id: ID(n),
    participantId: ID(owner),
    menuItemId: ID(500),
    variantId: null,
    quantity: 1,
    optionIds: [],
    removedIngredientIds: [],
    note: null,
    unitPriceMinor: 600,
    optionsPriceMinor: 0,
    lineTotalMinor: 600,
    name: { en: 'Hummus' },
    variantName: null,
    optionsSnapshot: [],
    removedIngredients: [],
    status: 'accepted',
    roundId: ID(50),
    shares: [],
    flags: [],
    priceChangedFromMinor: null,
    rejectionReason: null,
    voidedReason: null,
    ...changes,
  };
}

describe('the table’s columns (P4-T09.b)', () => {
  const rami = person(1, 'Rami');
  const lina = person(2, 'Lina');
  const teta = person(3, 'Teta', { addedByStaff: true });
  const gone = person(4, 'Sami', { status: 'left' });
  const away = person(5, 'Nour', { status: 'left' });
  const waiting = person(6, 'Omar', { status: 'pending_approval' });

  it('lists everyone at the table, people waiting to be let in, and people gone who still have a line, with their parts', () => {
    const shared = line(10, 1, {
      lineTotalMinor: 900,
      shares: [
        { participantId: ID(1), weight: 2 },
        { participantId: ID(2), weight: 1 },
      ],
    });
    const voided = line(11, 2, { status: 'voided', voidedReason: 'Mistake' });
    const samis = line(12, 4, { lineTotalMinor: 400 });
    const columns = personColumns({
      participants: [rami, lina, teta, gone, away, waiting],
      items: [shared, voided, samis],
    });
    expect(columns.map((column) => column.person.displayName)).toEqual([
      'Rami',
      'Lina',
      'Teta',
      'Sami',
      'Omar',
    ]);
    const [ramis, linas, tetas, samisColumn] = columns;
    expect(ramis?.own.map((entry) => entry.id)).toEqual([shared.id]);
    expect(ramis?.subtotalMinor).toBe(600);
    expect(linas?.own.map((entry) => entry.id)).toEqual([voided.id]);
    expect(linas?.sharedWith).toEqual([{ line: shared, part: '⅓' }]);
    // The voided line counts for nobody.
    expect(linas?.subtotalMinor).toBe(300);
    expect(tetas?.subtotalMinor).toBe(0);
    expect(samisColumn?.subtotalMinor).toBe(400);
  });

  it('rounds a part down and gives nothing to someone not on the line', () => {
    const third = line(20, 1, {
      lineTotalMinor: 1000,
      shares: [
        { participantId: ID(1), weight: 1 },
        { participantId: ID(2), weight: 1 },
        { participantId: ID(3), weight: 1 },
      ],
    });
    expect(partMinor(third, ID(2))).toBe(333);
    expect(partMinor(third, ID(9))).toBe(0);
    expect(partMinor(line(21, 1), ID(1))).toBe(600);
  });

  it('shows each status with the diner’s chip, and knows which lines staff can still change', () => {
    expect(lineTone('pending_approval')).toBe('waiting');
    expect(lineTone('preparing')).toBe('kitchen');
    expect(lineTone('voided')).toBe('refused');
    expect(lineTone('removed')).toBeNull();
    expect(isLive({ status: 'served' })).toBe(true);
    expect(isLive({ status: 'rejected' })).toBe(false);
    expect(voidNeeds({ status: 'accepted' })).toBe('item.void.before_preparing');
    expect(voidNeeds({ status: 'ready' })).toBe('item.void.any');
    expect(voidNeeds({ status: 'pending_approval' })).toBeNull();
  });

  it('reads again for this session’s events and the menu’s availability only', () => {
    expect(concernsSession('item.upserted', { sessionId: ID(60) }, ID(60))).toBe(true);
    expect(concernsSession('item.upserted', { sessionId: ID(61) }, ID(60))).toBe(false);
    expect(concernsSession('menu.availability_changed', {}, ID(60))).toBe(true);
    expect(concernsSession('round.submitted', null, ID(60))).toBe(false);
  });
});

describe('the dish picker (P4-T09.b)', () => {
  const salad = ID(500);
  const hummus = ID(501);
  const fries = ID(502);
  const dressing = ID(600);
  const lemon = ID(601);
  const tahini = ID(602);
  const onion = ID(700);
  const names = (en: string) => ({ en, ar: `${en} ع` });
  const allergens = { confirmedAt: null, statuses: {}, notes: {} };
  const item = (id: string, name: string, price: number, extra: Record<string, unknown> = {}) => ({
    id,
    token: 'D1',
    categoryId: ID(400),
    name: names(name),
    description: null,
    image: null,
    price,
    variants: [],
    spice: null,
    calories: null,
    diets: [],
    tags: [],
    ingredients: [],
    modifierGroupIds: [],
    allergens,
    schedule: null,
    ...extra,
  });
  const menu = {
    menu: {
      categories: [
        {
          id: ID(400),
          name: names('Mezze'),
          description: null,
          schedule: null,
          itemIds: [salad, hummus, fries],
        },
      ],
      items: {
        [salad]: item(salad, 'Fattoush', 600, {
          modifierGroupIds: [dressing],
          ingredients: [{ id: onion, name: names('Onion'), key: false, removable: true }],
        }),
        [hummus]: item(hummus, 'Hummus', 400),
        [fries]: item(fries, 'Fries', 300, {
          variants: [
            { id: ID(800), name: names('Small'), price: 300, default: true },
            { id: ID(801), name: names('Large'), price: 500, default: false },
          ],
        }),
      },
      modifierGroups: {
        [dressing]: {
          id: dressing,
          token: 'G1',
          name: names('Dressing'),
          min: 1,
          max: 1,
          options: [
            {
              id: lemon,
              name: names('Lemon'),
              delta: 0,
              default: true,
              addsAllergens: [],
              addsConfirmed: false,
            },
            {
              id: tahini,
              name: names('Tahini'),
              delta: 50,
              default: false,
              addsAllergens: [],
              addsConfirmed: false,
            },
          ],
        },
      },
    },
    unavailable: { itemIds: [hummus], optionIds: [lemon] },
  } as unknown as StaffMenu;

  it('lists the published dishes by category, marks what cannot be ordered, and searches', () => {
    const [mezze] = pickerCategories(menu, 'en');
    expect(mezze?.dishes.map((dish) => [dish.name, dish.unavailable])).toEqual([
      ['Fattoush', false],
      ['Hummus', true],
      ['Fries', false],
    ]);
    expect(pickerCategories(menu, 'ar', 'فتوش')).toEqual([]);
    expect(pickerCategories(menu, 'en', 'fri')[0]?.dishes.map((dish) => dish.name)).toEqual([
      'Fries',
    ]);
    // With both dressings off, the salad's required choice cannot be met.
    const bothOff = {
      ...menu,
      unavailable: { itemIds: [], optionIds: [lemon, tahini] },
    } as StaffMenu;
    expect(pickerCategories(bothOff, 'en')[0]?.dishes[0]?.unavailable).toBe(true);
    expect(pickerCategories({ menu: null, unavailable: menu.unavailable }, 'en')).toEqual([]);
  });

  it('checks the choices with the shared rules and prices the line', () => {
    const choices = pickerChoices(menu, salad, 'en');
    if (!choices) throw new Error('no salad');
    expect(choices.groups[0]?.options.map((option) => [option.name, option.unavailable])).toEqual([
      ['Lemon', true],
      ['Tahini', false],
    ]);
    expect(choices.removable).toEqual([{ id: onion, name: 'Onion' }]);
    const none = pickerCheck(menu, choices, { variantId: null, optionIds: [] }, 2);
    expect(none).toEqual({ totalMinor: 1200, groupsToFix: [dressing], ok: false });
    const tahiniTwice = pickerCheck(menu, choices, { variantId: null, optionIds: [tahini] }, 2);
    expect(tahiniTwice).toEqual({ totalMinor: 1300, groupsToFix: [], ok: true });
    const large = pickerChoices(menu, fries, 'en');
    if (!large) throw new Error('no fries');
    expect(pickerCheck(menu, large, { variantId: ID(801), optionIds: [] }, 1).totalMinor).toBe(500);
    expect(pickerChoices(menu, ID(999), 'en')).toBeNull();
  });
});
