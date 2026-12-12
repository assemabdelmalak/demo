import { type Locator, type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Menu search (P3-T05.a, ADR-054) on the seeded Beit Tayta menu, in English and Arabic at phone
 * width. The search button in the tab row opens a field; the results take the menu's place as
 * the diner types, with the matching words highlighted; "fatoush", "فتوش", "fattouch" and
 * "salata" all find Fattoush; nothing found offers a way back; a result opens the dish sheet like
 * a row does. With no JavaScript the field's form sends `?q=` and the server renders the same
 * results. Only reads the published menu.
 */

const SLUG = 'beit-tayta';
const FATTOUSH = { en: 'Fattoush', ar: 'فتّوش' } as const;
const TABBOULEH = { en: 'Tabbouleh', ar: 'تبّولة' } as const;
const KAFTA = { en: 'Kafta plate', ar: 'صحن كفتة' } as const;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

const searchButton = (page: Page) => page.getByTestId('menu-search').locator('summary');
const searchField = (page: Page) =>
  page.getByRole('searchbox', { name: dinerText('menu.search.label') });
const results = (page: Page) => page.getByTestId('search-result');

function result(page: Page, dish: { en: string; ar: string }): Locator {
  return results(page).filter({
    has: page.getByRole('heading', { name: pick(dish), exact: true }),
  });
}

async function openSearch(page: Page): Promise<Locator> {
  await searchButton(page).click();
  const field = searchField(page);
  await expect(field).toBeFocused();
  return field;
}

test.describe('menu search @smoke', () => {
  test('the acceptance words find Fattoush, highlighted, in place of the menu', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
    const field = await openSearch(page);
    // The field takes the whole bar: the tabs hide while it is open.
    await expect(page.getByTestId('category-tabs').locator('[data-tabs]')).toBeHidden();

    for (const query of ['fatoush', 'فتوش', 'fattouch']) {
      await field.fill(query);
      await expect(results(page).first()).toContainText(pick(FATTOUSH));
      await expect(result(page, FATTOUSH).getByTestId('search-match')).toHaveText(pick(FATTOUSH));
      await expect(page.getByTestId('menu-category').first()).toBeHidden();
    }

    // "salata" finds the salads by their category: Fattoush and Tabbouleh.
    await field.fill('salata');
    await expect(results(page)).toHaveCount(2);
    await expect(result(page, FATTOUSH)).toHaveCount(1);
    await expect(result(page, TABBOULEH)).toHaveCount(1);
    await expectAccessible();

    // Closing the search puts the whole menu back.
    await page.getByRole('link', { name: dinerText('menu.search.close') }).click();
    await expect(page.getByTestId('search-results')).toHaveCount(0);
    await expect(page.getByTestId('menu-category').first()).toBeVisible();
    await expect(page.getByTestId('category-tabs').locator('[data-tabs]')).toBeVisible();
    await expect(searchButton(page)).toBeFocused();
  });

  test('nothing found offers a way back; Escape closes the search', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    const field = await openSearch(page);
    await field.fill('pizza');
    const empty = page.getByTestId('search-empty');
    await expect(empty).toContainText(dinerText('menu.search.nothing', { query: 'pizza' }));
    await expect(results(page)).toHaveCount(0);
    await expectAccessible();

    await empty.getByRole('button', { name: dinerText('menu.search.clear') }).click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await expect(page.getByTestId('menu-category').first()).toBeVisible();

    await field.fill('kafta');
    await expect(result(page, KAFTA)).toHaveCount(1);
    await field.press('Escape');
    await expect(searchField(page)).toBeHidden();
    await expect(page.getByTestId('menu-category').first()).toBeVisible();
  });

  test('a result opens the dish sheet, and closing it comes back to the results', async ({
    page,
  }) => {
    await page.goto(`/r/${SLUG}`);
    const field = await openSearch(page);
    await field.fill('fatoush');
    const link = result(page, FATTOUSH).getByRole('link', { name: pick(FATTOUSH), exact: true });
    await link.click();
    const sheet = page.getByRole('dialog', { name: pick(FATTOUSH) });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}$`));
    await expect(link).toBeFocused();
    await expect(field).toHaveValue('fatoush');
  });

  test('with JavaScript switched off, the field sends the search and the server answers', async ({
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
    await searchField(page).fill('fattouch');
    await searchField(page).press('Enter');
    // The filter fields belong to the same form (P3-T05.b), so the browser also sends the price
    // slider at its top and an empty spice choice; the server reads both as "no filter".
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}\\?q=fattouch(&|$)`));
    await expect(result(page, FATTOUSH)).toHaveCount(1);
    await expect(page.getByTestId('menu-category').first()).toBeHidden();
    await context.close();
  });
});
