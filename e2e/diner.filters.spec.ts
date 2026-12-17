import { type Locator, type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Menu filters (P3-T05.b, ADR-054, ALLERGEN_SAFETY §4) on the seeded Beit Tayta menu, in English
 * and Arabic at phone width. The chips sit under the open search bar: diets, "Exclude allergens"
 * with the 14 allergens, the highest price and the spice level. Excluding tree nuts never lists
 * Muhammara or Fried kibbeh and lists Vine leaves (never confirmed) in the folded "Not confirmed
 * (ask staff)" group. With no JavaScript the chips' fields go with the search form and the server
 * renders the same results. Only reads the published menu.
 */

const SLUG = 'beit-tayta';
const DISH = {
  hummus: { en: 'Hummus', ar: 'حمّص' },
  vineLeaves: { en: 'Vine leaves', ar: 'ورق عنب' },
  muhammara: { en: 'Muhammara', ar: 'محمّرة' },
  kibbeh: { en: 'Fried kibbeh (4)', ar: 'كبّة مقلية' },
  batata: { en: 'Batata harra', ar: 'بطاطا حرّة' },
  kafta: { en: 'Kafta plate', ar: 'صحن كفتة' },
  knefeh: { en: 'Knefeh', ar: 'كنافة' },
  fattoush: { en: 'Fattoush', ar: 'فتّوش' },
} as const;
const TREE_NUTS = { en: 'Tree nuts', ar: 'المكسّرات' } as const;
const MILK = { en: 'Milk', ar: 'الحليب ومشتقاته' } as const;
const NOT_SPICY = { en: 'Not spicy', ar: 'غير حارّ' } as const;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

const searchButton = (page: Page) => page.getByTestId('menu-search').locator('summary');
const results = (page: Page) => page.getByTestId('search-results');
const notConfirmedGroup = (page: Page) => page.getByTestId('filter-not-confirmed');

function dishIn(scope: Locator, dish: { en: string; ar: string }): Locator {
  return scope
    .getByTestId('search-result')
    .filter({ has: scope.page().getByRole('heading', { name: pick(dish), exact: true }) });
}

async function excludeTreeNuts(page: Page): Promise<void> {
  await page.getByTestId('filter-allergens').locator('summary').click();
  await page.getByRole('checkbox', { name: pick(TREE_NUTS), exact: true }).check();
}

test.describe('menu filters @smoke', () => {
  test('excluding tree nuts lists only dishes confirmed free, with Vine leaves set apart', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
    await searchButton(page).click();
    await expect(page.getByTestId('filter-allergens')).toBeVisible();
    await excludeTreeNuts(page);

    const list = results(page);
    await expect(dishIn(list, DISH.hummus)).toHaveCount(1);
    await expect(page.getByTestId('menu-category').first()).toBeHidden();
    // Contains tree nuts: hidden everywhere, the folded group included.
    for (const dish of [DISH.muhammara, DISH.kibbeh, DISH.knefeh]) {
      await expect(dishIn(list, dish)).toHaveCount(0);
    }
    await expect(page.getByTestId('filter-hidden')).toBeVisible();
    // No seeded option adds tree nuts, so no row carries an option note.
    await expect(list.getByTestId('filter-extras-note')).toHaveCount(0);
    await expect(list.getByTestId('filter-every-choice-note')).toHaveCount(0);

    // Never confirmed: in the folded "Not confirmed (ask staff)" group, not among the matches.
    const group = notConfirmedGroup(page);
    await expect(group).not.toHaveAttribute('open', '');
    await expect(dishIn(group, DISH.vineLeaves)).toBeHidden();
    await group.locator('summary').click();
    await expect(dishIn(group, DISH.vineLeaves)).toBeVisible();
    await expect(
      list.locator(':scope > ul').getByRole('heading', { name: pick(DISH.vineLeaves) }),
    ).toHaveCount(0);
    await expectAccessible();

    // The chip says how many are excluded; clearing brings the whole menu back.
    await expect(page.getByTestId('filter-allergens').locator('summary')).toContainText('1');
    await page.getByTestId('filter-clear').click();
    await expect(results(page)).toHaveCount(0);
    await expect(page.getByTestId('menu-category').first()).toBeVisible();
  });

  test('an optional extra with an excluded allergen is told under the dish', async ({ page }) => {
    await page.goto(`/r/${SLUG}`);
    await searchButton(page).click();
    await page.getByTestId('filter-allergens').locator('summary').click();
    await page.getByRole('checkbox', { name: pick(MILK), exact: true }).check();
    // Fattoush is confirmed free of milk; its optional halloumi adds it (SEED_DATA).
    const fattoush = dishIn(results(page), DISH.fattoush);
    await expect(fattoush).toHaveCount(1);
    await expect(fattoush.getByTestId('filter-extras-note')).toHaveText(
      dinerText('menu.filters.extrasAdd'),
    );
    // No seeded dish has a required choice that adds milk in every option (unit-tested instead).
    await expect(results(page).getByTestId('filter-every-choice-note')).toHaveCount(0);
  });

  test('diets, spice and price narrow the menu, and combine with the search', async ({ page }) => {
    await page.goto(`/r/${SLUG}`);
    await searchButton(page).click();

    await page.getByTestId('filter-diet-vegan').click();
    await expect(dishIn(results(page), DISH.hummus)).toHaveCount(1);
    await expect(dishIn(results(page), DISH.kafta)).toHaveCount(0);
    await expect(dishIn(results(page), DISH.batata)).toHaveCount(1);

    await page.getByTestId('filter-spice').locator('summary').click();
    await page
      .getByTestId('filter-spice')
      .getByRole('radio', { name: pick(NOT_SPICY), exact: true })
      .check();
    await expect(dishIn(results(page), DISH.batata)).toHaveCount(0);
    await expect(dishIn(results(page), DISH.hummus)).toHaveCount(1);

    // Vegan and not spicy, up to $5.00: Hummus ($5.00) stays, Vine leaves ($6.00) goes.
    await page.getByTestId('filter-price').locator('summary').click();
    await page.getByTestId('filter-price').getByRole('slider').fill('500');
    await expect(dishIn(results(page), DISH.vineLeaves)).toHaveCount(0);
    await expect(dishIn(results(page), DISH.hummus)).toHaveCount(1);

    // Typing narrows the filtered list further.
    await page.getByRole('searchbox', { name: dinerText('menu.search.label') }).fill('kafta');
    await expect(page.getByTestId('search-empty')).toBeVisible();
    await expect(
      page
        .getByTestId('search-empty')
        .getByRole('button', { name: dinerText('menu.filters.clear') }),
    ).toBeVisible();
  });

  test('with JavaScript switched off, the chips go with the search form', async ({
    browser,
  }, testInfo) => {
    const { baseURL, storageState, viewport } = testInfo.project.use;
    const context = await browser.newContext({
      baseURL,
      storageState,
      viewport,
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(`/r/${SLUG}`);
    await searchButton(page).click();
    await excludeTreeNuts(page);
    await page.getByTestId('filter-submit').click();
    await expect(page).toHaveURL(/avoid=tree_nuts/);
    await expect(dishIn(results(page), DISH.hummus)).toHaveCount(1);
    await expect(dishIn(results(page), DISH.muhammara)).toHaveCount(0);
    // The folded group opens without JavaScript too (native <details>).
    await notConfirmedGroup(page).locator('summary').click();
    await expect(dishIn(notConfirmedGroup(page), DISH.vineLeaves)).toHaveCount(1);
    await expect(page.getByTestId('menu-category').first()).toBeHidden();
    await context.close();
  });
});
