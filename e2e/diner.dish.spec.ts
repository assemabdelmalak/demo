import { type Locator, type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The dish sheet and its options (P3-T04.a, ADR-052) on the seeded Beit Tayta menu, in English
 * and Arabic at phone width. A tap on Fattoush opens it in a sheet over the menu; its "Add
 * protein" group (choose at most one) changes the price as the diner picks; the back gesture and
 * Escape close it and put focus back on the dish. The same dish opens on a page of its own from
 * a shared link, and with no JavaScript. Only reads the published menu, which no other test
 * publishes over.
 */

const SLUG = 'beit-tayta';
const FATTOUSH = { en: 'Fattoush', ar: 'فتّوش' } as const;
const PROTEIN = { en: 'Add protein', ar: 'أضف بروتين' } as const;
const CHICKEN = { en: 'Chicken', ar: 'دجاج' } as const;
const HALLOUMI = { en: 'Halloumi', ar: 'حلّوم' } as const;
const FRIED_BREAD = { en: 'fried bread', ar: 'خبز مقلي' } as const;

const pick = (text: { en: string; ar: string }) => text[localeOf()];
const other = (text: { en: string; ar: string }) => text[localeOf() === 'en' ? 'ar' : 'en'];

function dishLink(page: Page): Locator {
  return page.getByRole('link', { name: pick(FATTOUSH), exact: true });
}

/** What the sheet and the dish page share: names, ingredients, the group, the live price. */
async function expectFattoushChoices(scope: Locator): Promise<void> {
  await expect(scope.getByTestId('dish-other-name')).toHaveText(other(FATTOUSH));
  await expect(scope.getByText(dinerText('menu.dish.ingredients'), { exact: true })).toBeVisible();
  const removable = scope
    .getByTestId('dish-ingredients')
    .getByRole('listitem')
    .filter({ has: scope.page().getByTestId('can-remove') });
  await expect(removable).toHaveCount(1);
  await expect(removable).toContainText(pick(FRIED_BREAD));
  const group = scope.getByTestId('option-group');
  await expect(group).toHaveCount(1);
  await expect(group).toContainText(pick(PROTEIN));
  await expect(group.getByTestId('option-rule')).toHaveText(dinerText('menu.options.optional'));
  await expect(group.getByRole('radio', { name: dinerText('menu.options.none') })).toBeChecked();

  const price = scope.getByTestId('dish-price');
  await expect(price).toContainText('$6.50');
  await group.getByRole('radio', { name: pick(CHICKEN) }).check();
  await expect(price).toContainText('$9.50');
  await group.getByRole('radio', { name: pick(HALLOUMI) }).check();
  await expect(price).toContainText('$9.00');
  await expect(group.getByRole('radio', { name: pick(CHICKEN) })).not.toBeChecked();
  await group.getByRole('radio', { name: dinerText('menu.options.none') }).check();
  await expect(price).toContainText('$6.50');
}

test.describe('the dish sheet and its options @smoke', () => {
  test('a dish opens in a sheet over the menu; back and Escape close it', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    const link = dishLink(page);
    await link.click();
    const sheet = page.getByRole('dialog', { name: pick(FATTOUSH) });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}/d/[0-9a-f-]{36}$`));
    // The menu stays underneath the sheet.
    await expect(page.getByTestId('menu-dish').first()).toBeAttached();
    await expectFattoushChoices(sheet);
    await expectAccessible();

    // The back gesture closes the sheet, back on the menu, with focus on the dish's row.
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}$`));
    await expect(link).toBeFocused();

    // Escape closes it too, and takes the dish out of the history.
    await link.click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}$`));
    await expect(link).toBeFocused();

    // And the close button.
    await link.click();
    await sheet.getByRole('button', { name: dinerText('menu.dish.close') }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}$`));
  });

  test('a shared link opens the dish on its own page with the same choices', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    const href = await dishLink(page).getAttribute('href');
    expect(href).toMatch(new RegExp(`^/r/${SLUG}/d/[0-9a-f-]{36}$`));
    await page.goto(href ?? '');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(FATTOUSH));
    await expectFattoushChoices(page.getByRole('main'));
    await expectAccessible();
    await page.getByRole('link', { name: dinerText('menu.dish.back') }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}$`));
  });

  test('with JavaScript switched off, the dish page still lists its choices', async ({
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
    await dishLink(page).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(FATTOUSH));
    const group = page.getByTestId('option-group');
    await expect(group).toContainText(pick(PROTEIN));
    await expect(group.getByRole('radio')).toHaveCount(3);
    await expect(page.getByTestId('dish-price')).toContainText('$6.50');
    await context.close();
  });
});
