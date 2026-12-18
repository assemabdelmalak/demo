import { type Locator, type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The dish sheet and its options (P3-T04.a, ADR-052) on the seeded Beit Tayta menu, in English
 * and Arabic at phone width. A tap on Fattoush opens it in a sheet over the menu; its "Add
 * protein" group (choose at most one) changes the price as the diner picks; the back gesture and
 * Escape close it and put focus back on the dish. The same dish opens on a page of its own from
 * a shared link, and with no JavaScript.
 *
 * Then the allergen section (P3-T04.b, ALLERGEN_SAFETY §4): Vine leaves, never confirmed, says so
 * in one line; confirmed dishes show the stamp and their groups in AS §4's order; each option says
 * what it adds, or that its impact is not confirmed; the kitchen footer always; no order button
 * yet. Only reads the published menu, which no other test publishes over.
 */

const SLUG = 'beit-tayta';
const FATTOUSH = { en: 'Fattoush', ar: 'فتّوش' } as const;
const PROTEIN = { en: 'Add protein', ar: 'أضف بروتين' } as const;
const CHICKEN = { en: 'Chicken', ar: 'دجاج' } as const;
const HALLOUMI = { en: 'Halloumi', ar: 'حلّوم' } as const;
const FRIED_BREAD = { en: 'fried bread', ar: 'خبز مقلي' } as const;
const VINE_LEAVES = { en: 'Vine leaves', ar: 'ورق عنب' } as const;
const MUHAMMARA = { en: 'Muhammara', ar: 'محمّرة' } as const;
const KAFTA = { en: 'Kafta plate', ar: 'صحن كفتة' } as const;
const MIXED_GRILL = { en: 'Mixed grill', ar: 'مشاوي مشكّلة' } as const;
const EXTRA_TOUM = { en: 'Extra garlic sauce', ar: 'صلصة ثوم إضافية' } as const;
const MILK = { en: 'Milk', ar: 'الحليب ومشتقاته' } as const;
const MUSTARD = { en: 'Mustard', ar: 'الخردل' } as const;

const pick = (text: { en: string; ar: string }) => text[localeOf()];
const other = (text: { en: string; ar: string }) => text[localeOf() === 'en' ? 'ar' : 'en'];

function dishLink(page: Page, dish: { en: string; ar: string } = FATTOUSH): Locator {
  return page.getByRole('link', { name: pick(dish), exact: true });
}

/** Opens a dish of the menu in its sheet. */
async function openDish(page: Page, dish: { en: string; ar: string }): Promise<Locator> {
  await dishLink(page, dish).click();
  const sheet = page.getByRole('dialog', { name: pick(dish) });
  await expect(sheet).toBeVisible();
  return sheet;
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

test.describe("the allergen section and the options' allergens @smoke", () => {
  test('a dish never confirmed says so in one line, with the footer and no order button', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    const sheet = await openDish(page, VINE_LEAVES);
    // The sheet slides up from the bottom of the screen (UX §5).
    expect(await sheet.evaluate((element) => getComputedStyle(element).animationName)).toBe(
      'sheet-in-bottom',
    );
    const allergens = sheet.getByTestId('dish-allergens');
    await expect(allergens).toHaveAttribute('data-kind', 'never');
    await expect(allergens.getByTestId('allergens-never')).toHaveText(dinerText('allergens.never'));
    await expect(allergens.getByTestId('allergens-stamp')).toHaveCount(0);
    await expect(allergens.getByTestId('allergen-group')).toHaveCount(0);
    await expect(allergens.getByTestId('allergens-footer')).toHaveText(
      dinerText('allergens.footer'),
    );
    // Away from a table there is nothing to join or order, and asking comes with the assistant
    // (Phase 7): the close button is the sheet's only one.
    await expect(sheet.getByTestId('dish-cta')).toHaveAttribute('data-cta', 'none');
    await expect(sheet.getByRole('button')).toHaveCount(1);
    await expectAccessible();
  });

  test('a confirmed dish shows the stamp and its groups in order', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    // Muhammara: tree nuts and gluten, sesame traces, the rest confirmed not present.
    let sheet = await openDish(page, MUHAMMARA);
    let allergens = sheet.getByTestId('dish-allergens');
    await expect(allergens).toHaveAttribute('data-kind', 'confirmed');
    // "Confirmed by Beit Tayta on 12 Dec 2026": the words before the restaurant's name.
    const stampStart = dinerText('allergens.stamp').split('{')[0] ?? '';
    await expect(allergens.getByTestId('allergens-stamp')).toContainText(stampStart.trim());
    let groups = allergens.getByTestId('allergen-group');
    await expect(groups).toHaveCount(3);
    expect(await groups.evaluateAll((nodes) => nodes.map((node) => node.dataset.status))).toEqual([
      'contains',
      'may_contain',
      'free',
    ]);
    await expect(groups.nth(0)).toContainText(dinerText('allergens.contains'));
    await expect(groups.nth(0).getByRole('listitem')).toHaveCount(2);
    await expect(groups.nth(1)).toContainText(dinerText('allergens.mayContain'));
    await expect(groups.nth(1).getByRole('listitem')).toHaveCount(1);
    await expect(groups.nth(2)).toContainText(dinerText('allergens.notPresent'));
    await expect(groups.nth(2).getByRole('listitem')).toHaveCount(11);
    await expect(allergens.getByTestId('allergens-footer')).toBeVisible();
    await expectAccessible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    // The kafta plate: mustard was never confirmed, the rest is not present. "Not confirmed" last.
    sheet = await openDish(page, KAFTA);
    allergens = sheet.getByTestId('dish-allergens');
    groups = allergens.getByTestId('allergen-group');
    expect(await groups.evaluateAll((nodes) => nodes.map((node) => node.dataset.status))).toEqual([
      'free',
      'unknown',
    ]);
    await expect(groups.nth(1)).toContainText(dinerText('allergens.notConfirmed'));
    await expect(groups.nth(1).getByRole('listitem')).toHaveText([pick(MUSTARD)]);
  });

  test('each option says what it adds, or that its impact is not confirmed', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    // Fattoush: Halloumi adds milk (confirmed); Chicken adds nothing (confirmed), so no line.
    let sheet = await openDish(page, FATTOUSH);
    const halloumi = sheet.getByRole('radio', { name: pick(HALLOUMI) });
    await expect(halloumi).toHaveAccessibleDescription(
      dinerText('menu.options.adds', { allergens: pick(MILK) }),
    );
    await expect(sheet.getByRole('radio', { name: pick(CHICKEN) })).toHaveAccessibleDescription('');
    await expect(sheet.getByTestId('option-allergens')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    // The mixed grill: its sides and the extra toum were never confirmed.
    sheet = await openDish(page, MIXED_GRILL);
    const notConfirmed = sheet.locator(
      '[data-testid="option-allergens"][data-kind="notConfirmed"]',
    );
    await expect(notConfirmed).toHaveCount(3);
    await expect(notConfirmed.first()).toHaveText(dinerText('menu.options.impactNotConfirmed'));
    await expect(
      sheet
        .getByRole('checkbox', { name: pick(EXTRA_TOUM) })
        .or(sheet.getByRole('radio', { name: pick(EXTRA_TOUM) })),
    ).toHaveAccessibleDescription(dinerText('menu.options.impactNotConfirmed'));
    await expectAccessible();
  });
});
