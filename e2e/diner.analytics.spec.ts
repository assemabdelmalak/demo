import { type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText, watchMenuEvents } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Menu analytics on the phone (P3-T07.b, ADR-056), on the seeded Beit Tayta menu in English and
 * Arabic: a browse (open the menu, read a category, search, filter, open a dish) sends one event
 * of each kind to `POST /v1/public/events`, in the shape the API takes, and the API accepts them
 * with the phone's device cookie. A restaurant's link is not a scan (diner.menu.spec.ts checks
 * the table's). Writes only anonymous events.
 */

const SLUG = 'beit-tayta';
const FATTOUSH = { en: 'Fattoush', ar: 'فتّوش' } as const;
const TREE_NUTS = { en: 'Tree nuts', ar: 'المكسّرات' } as const;
const pick = (text: { en: string; ar: string }) => text[localeOf()];
const searchField = (page: Page) =>
  page.getByRole('searchbox', { name: dinerText('menu.search.label') });

test.describe('menu analytics @smoke', () => {
  test('a browse sends what the diner looked at, searched and filtered', async ({ page }) => {
    const sent = watchMenuEvents(page);
    await page.goto(`/r/${SLUG}`);
    // The device cookie is in place once the live connection is open (P3-T09).
    await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
    const firstCategory = await page.getByTestId('menu-category').first().getAttribute('id');

    // The first category stays on screen for a second: it counts as looked at.
    await page.waitForTimeout(1_300);

    await page.getByTestId('menu-search').locator('summary').click();
    await searchField(page).fill(pick(FATTOUSH));
    await expect(page.getByTestId('search-result').first()).toContainText(pick(FATTOUSH));
    // Once the diner stops typing.
    await page.waitForTimeout(1_800);

    await page.getByTestId('filter-allergens').locator('summary').click();
    await page.getByRole('checkbox', { name: pick(TREE_NUTS), exact: true }).check();
    await page.waitForTimeout(1_300);

    await page
      .getByTestId('search-result')
      .getByRole('link', { name: pick(FATTOUSH), exact: true })
      .click();
    await expect(page.getByRole('dialog', { name: pick(FATTOUSH) })).toBeVisible();

    await sent.send();
    await expect
      .poll(() => new Set(sent.types()))
      .toEqual(new Set(['menu_view', 'category_view', 'search', 'filter', 'dish_view']));
    await expect.poll(() => sent.answers).toContain(202);
    const count = (type: string) => sent.types().filter((sentType) => sentType === type).length;
    expect([count('menu_view'), count('search'), count('filter'), count('dish_view')]).toEqual([
      1, 1, 1, 1,
    ]);

    const [restaurantId] = new Set(sent.events.map((event) => event.restaurantId));
    expect(new Set(sent.events.map((event) => event.restaurantId)).size).toBe(1);
    expect(restaurantId).toMatch(/^[0-9a-f-]{36}$/u);
    const first = (type: string) => sent.events.find((event) => event.type === type);
    expect(`category-${String(first('category_view')?.categoryId)}`).toBe(firstCategory);
    expect(first('search')?.query).toBe(pick(FATTOUSH));
    expect(first('search')?.results).toBeGreaterThanOrEqual(1);
    expect(first('filter')).toMatchObject({
      diets: [],
      avoid: ['tree_nuts'],
      maxPrice: null,
      maxSpice: null,
    });
    expect(first('dish_view')?.dishId).toMatch(/^[0-9a-f-]{36}$/u);
    for (const event of sent.events) expect(event.locale).toBe(localeOf());

    // Sent once: a later send has nothing new.
    const total = sent.events.length;
    await sent.send();
    await page.waitForTimeout(300);
    expect(sent.events).toHaveLength(total);
  });

  test("a dish's own page reports the dish, and the menu's events are not sent again", async ({
    page,
  }) => {
    const menu = watchMenuEvents(page);
    await page.goto(`/r/${SLUG}`);
    await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
    await menu.send();
    await expect.poll(() => menu.types()).toContain('menu_view');
    const href = await page
      .getByRole('link', { name: pick(FATTOUSH), exact: true })
      .getAttribute('href');

    const dish = watchMenuEvents(page);
    await page.goto(href ?? '');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(FATTOUSH));
    await dish.send();
    await expect.poll(() => dish.types()).toEqual(['dish_view']);
    await expect.poll(() => dish.answers).toEqual([202]);
  });
});
