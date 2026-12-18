import { randomUUID } from 'node:crypto';

import { type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

import { API_URL, localeOf, signUpOwner } from './console-helpers';
import {
  dinerText,
  FIRST_LOAD_JS_CEILING,
  firstLoadJsBytes,
  openTableSheet,
  watchMenuEvents,
} from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Adding dishes to one's order from the phone (P4-T05.b, ADR-062), in English and Arabic at phone
 * width. One owner per project builds a small restaurant through the API: Fattoush with an
 * optional protein and fried bread the diner may leave out, ordering on, two tables. A diner
 * joins, adds Fattoush with chicken, without the bread, two of them and a note; changes it to
 * one with halloumi; and removes it. At the other table, a draft is flagged "No longer
 * available" once the kitchen switches the dish off, with no reload. The lines are in the
 * Table sheet's Mine tab, opened from the table bar (P4-T07).
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Draft Kitchen', ar: 'مطبخ المسودّات' } as const;
const FATTOUSH = { en: 'Fattoush', ar: 'فتّوش' } as const;
const CHICKEN = { en: 'Chicken', ar: 'دجاج' } as const;
const HALLOUMI = { en: 'Halloumi', ar: 'حلّوم' } as const;
const BREAD = { en: 'fried bread', ar: 'خبز مقلي' } as const;
/** A switched-off dish reaches open menus within 2 s (P3-T09); a little room for the test. */
const LIVE_WITHIN_MS = 5_000;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  restaurantId: string;
  fattoushId: string;
  order: { label: string; qrToken: string };
  soldOut: { label: string; qrToken: string };
}

let world: World;

async function write<T>(method: 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const response = await world.api[method](`${API_URL}${path}`, {
    headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** Opens a table's page, waits for the live connection, and joins with a name. */
async function joinTable(page: Page, table: { label: string; qrToken: string }, name: string) {
  await page.goto(`/t/${table.qrToken}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
  await page.getByTestId('table-pill').click();
  const sheet = page.getByTestId('join-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  await sheet
    .getByRole('button', { name: dinerText('table.sheet.submit', { label: table.label }) })
    .click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
}

/** The dish sheet over the table's menu. */
async function openFattoush(page: Page) {
  await page.getByRole('link', { name: pick(FATTOUSH), exact: true }).click();
  const sheet = page.getByRole('dialog', { name: pick(FATTOUSH) });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** "Add to my order · …" or "Save changes · …", whatever the price. */
const withPrice = (key: string) =>
  new RegExp(`^${dinerText(key, { price: '' }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

const lines = (page: Page) =>
  page.getByTestId('table-sheet').getByTestId('my-drafts').getByTestId('draft-line');

test.describe.serial('adding dishes to one’s order from the phone @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120_000);
    const locale = localeOf();
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    const ownerPage = await owner.newPage();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(ownerPage, `E2E Draft ${stamp}`);
    world = { owner, api: owner.request } as World;

    const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug: `e2e-draft-${stamp}`,
    });
    world.restaurantId = rid;
    await write('patch', `/v1/restaurants/${rid}`, {
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      orderingMode: 'diner_direct',
      groupOrderingEnabled: true,
      lockNewJoinersDefault: false,
    });
    const protein = await write<{ id: string }>('post', `/v1/restaurants/${rid}/modifier-groups`, {
      name: { en: 'Add protein', ar: 'أضف بروتين' },
      minSelect: 0,
      maxSelect: 1,
      options: [
        {
          name: CHICKEN,
          priceDeltaMinor: 300,
          isDefault: false,
          isAvailable: true,
          addsAllergens: [],
        },
        {
          name: HALLOUMI,
          priceDeltaMinor: 250,
          isDefault: false,
          isAvailable: true,
          addsAllergens: ['milk'],
        },
      ],
    });
    const { id: categoryId } = await write<{ id: string }>(
      'post',
      `/v1/restaurants/${rid}/categories`,
      { name: { en: 'Salads', ar: 'سلطات' } },
    );
    const fattoush = await write<{ id: string }>('post', `/v1/restaurants/${rid}/items`, {
      categoryId,
      name: FATTOUSH,
      basePriceMinor: 650,
      ingredients: [
        { name: { en: 'lettuce', ar: 'خس' }, isKey: true, isRemovable: false },
        { name: BREAD, isKey: true, isRemovable: true },
      ],
      modifierGroupIds: [protein.id],
    });
    world.fattoushId = fattoush.id;
    await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
    const table = async (label: string) => {
      const { qrToken } = await write<{ qrToken: string }>(
        'post',
        `/v1/restaurants/${rid}/tables`,
        { label },
      );
      return { label, qrToken };
    };
    Object.assign(world, { order: await table('3'), soldOut: await table('6') });
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
  });

  test('add Fattoush with its choice, change it, then remove it', async ({
    page,
    expectAccessible,
  }) => {
    const sent = watchMenuEvents(page);
    await joinTable(page, world.order, localeOf() === 'ar' ? 'رامي' : 'Rami');

    // Two Fattoush with chicken, without the bread, with a note.
    let sheet = await openFattoush(page);
    await expect(sheet.getByTestId('dish-cta')).toHaveAttribute('data-cta', 'add');
    await sheet.getByRole('radio', { name: pick(CHICKEN) }).check();
    await sheet
      .getByRole('checkbox', { name: dinerText('menu.order.without', { name: pick(BREAD) }) })
      .check();
    await sheet.getByRole('button', { name: dinerText('menu.order.more') }).click();
    await expect(sheet.getByTestId('dish-quantity-value')).toHaveText('2');
    await sheet.getByLabel(dinerText('menu.order.note')).fill('Dressing on the side');
    await expectAccessible();
    const add = sheet.getByTestId('dish-add');
    await expect(add).toHaveText(withPrice('menu.order.add'));
    await add.click();

    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/t/${world.order.qrToken}$`));
    await expect(page.getByTestId('draft-notice')).toHaveText(
      dinerText('table.drafts.added', { name: pick(FATTOUSH) }),
    );
    await expect(page.getByTestId('table-bar-button')).toHaveAttribute('data-count', '2');
    const order = await openTableSheet(page);
    await expect(
      order.getByRole('heading', { name: dinerText('table.drafts.title') }),
    ).toBeVisible();
    await expect(lines(page)).toHaveCount(1);
    const line = lines(page).first();
    await expect(line.getByTestId('draft-name')).toHaveText(pick(FATTOUSH));
    await expect(line.getByTestId('draft-quantity')).toHaveText(
      dinerText('table.drafts.quantity', { count: '2' }),
    );
    const details = line.getByTestId('draft-details');
    await expect(details).toContainText(pick(CHICKEN));
    await expect(details).toContainText(dinerText('table.drafts.without', { name: pick(BREAD) }));
    await expect(details).toContainText('Dressing on the side');
    await expect(page.getByTestId('draft-notice')).toHaveText(
      dinerText('table.drafts.added', { name: pick(FATTOUSH) }),
    );
    await expect(line).toHaveAttribute('data-unavailable', 'false');
    // Closing the sheet swaps the page title back a moment later; wait for it.
    await expect(page).toHaveTitle(new RegExp(pick(NAME)));
    await expectAccessible();

    // The dish added is counted (`add_to_cart`, ADR-056).
    await sent.send();
    await expect
      .poll(() => sent.events.filter((event) => event.type === 'add_to_cart'))
      .toEqual([
        expect.objectContaining({ restaurantId: world.restaurantId, dishId: world.fattoushId }),
      ]);

    // The line is the server's: a reload keeps it.
    await page.reload();
    await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
    await openTableSheet(page);
    await expect(lines(page)).toHaveCount(1);

    // Change it: one, with halloumi instead.
    await lines(page)
      .first()
      .getByRole('link', { name: dinerText('table.drafts.changeLabel', { name: pick(FATTOUSH) }) })
      .click();
    sheet = page.getByRole('dialog', { name: pick(FATTOUSH) });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('radio', { name: pick(CHICKEN) })).toBeChecked();
    await expect(sheet.getByTestId('dish-quantity-value')).toHaveText('2');
    await expect(sheet.getByLabel(dinerText('menu.order.note'))).toHaveValue(
      'Dressing on the side',
    );
    await sheet.getByRole('radio', { name: pick(HALLOUMI) }).check();
    await sheet.getByRole('button', { name: dinerText('menu.order.less') }).click();
    const save = sheet.getByTestId('dish-add');
    await expect(save).toHaveText(withPrice('menu.order.save'));
    await save.click();

    await expect(sheet).toBeHidden();
    await openTableSheet(page);
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page).first().getByTestId('draft-quantity')).toHaveText(
      dinerText('table.drafts.quantity', { count: '1' }),
    );
    await expect(lines(page).first().getByTestId('draft-details')).toContainText(pick(HALLOUMI));
    await expect(lines(page).first().getByTestId('draft-details')).not.toContainText(pick(CHICKEN));
    // A change is not a new dish added.
    await sent.send();
    expect(sent.events.filter((event) => event.type === 'add_to_cart')).toHaveLength(1);

    // Remove it.
    await lines(page)
      .first()
      .getByRole('button', {
        name: dinerText('table.drafts.removeLabel', { name: pick(FATTOUSH) }),
      })
      .click();
    await expect(lines(page)).toHaveCount(0);
    await expect(page.getByTestId('my-drafts')).toBeHidden();
    await expect(page.getByTestId('mine-empty')).toBeVisible();
    await expect(page.getByTestId('draft-notice')).toHaveText(
      dinerText('table.drafts.removed', { name: pick(FATTOUSH) }),
    );
    await page.reload();
    await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
    await expect(page.getByTestId('table-bar-button')).toHaveAttribute('data-count', '0');
    await openTableSheet(page);
    await expect(lines(page)).toHaveCount(0);
  });

  test('a draft shows "No longer available" once the kitchen switches the dish off', async ({
    page,
  }) => {
    await joinTable(page, world.soldOut, 'Maya');
    const sheet = await openFattoush(page);
    await sheet.getByTestId('dish-add').click();
    await expect(sheet).toBeHidden();
    await openTableSheet(page);
    const line = lines(page).first();
    await expect(line).toHaveAttribute('data-unavailable', 'false');

    await write(
      'patch',
      `/v1/restaurants/${world.restaurantId}/items/${world.fattoushId}/availability`,
      {
        isAvailable: false,
      },
    );
    try {
      await expect(line).toHaveAttribute('data-unavailable', 'true', { timeout: LIVE_WITHIN_MS });
      await expect(line.getByTestId('draft-unavailable')).toContainText(
        dinerText('table.drafts.unavailable'),
      );
      // The diner can still take it off their order.
      await line
        .getByRole('button', {
          name: dinerText('table.drafts.removeLabel', { name: pick(FATTOUSH) }),
        })
        .click();
      await expect(lines(page)).toHaveCount(0);
    } finally {
      await write(
        'patch',
        `/v1/restaurants/${world.restaurantId}/items/${world.fattoushId}/availability`,
        { isAvailable: true },
      );
    }
  });

  test('the table page’s first JavaScript stays under the ceiling', async ({ page, request }) => {
    const bytes = await firstLoadJsBytes(page, request, `/t/${world.order.qrToken}`);
    expect(bytes).toBeLessThan(FIRST_LOAD_JS_CEILING);
  });
});
