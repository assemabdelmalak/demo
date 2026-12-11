import { type Locator, type Page } from '@playwright/test';

import {
  expectNoHorizontalScroll,
  field,
  format,
  localeOf,
  signUpOwner,
  submitPastRateLimit,
  text,
} from './console-helpers';
import { expect, test } from './fixtures';

/**
 * Dishes (P2-T04.b) on a 360 px phone, in English (phone-console) and Arabic (phone-console-ar):
 * a new owner picks a category with its chip (one category's dishes show at a time), adds dishes
 * with one price and with sizes, marks one sold out, changes a price in place, moves a dish to
 * another category with the bulk bar, and is asked before an unsaved edit is lost. In the seeded restaurant, editing the description of a dish whose allergens are
 * confirmed warns that they will need confirming again (nothing is saved there).
 */

const CATEGORIES = {
  mezze: { en: 'Mezze', ar: 'مازة' },
  grills: { en: 'Grills', ar: 'مشاوي' },
} as const;
const DISHES = {
  hummus: { en: 'Hummus', ar: 'حمص' },
  grill: { en: 'Mixed grill', ar: 'مشاوي مشكلة' },
} as const;

const nameIn = (names: { en: string; ar: string }) => names[localeOf()];
const languageLabel = (key: string, language: 'en' | 'ar') =>
  format(key, { language: text(`contentLanguage.${language}`) });

function group(page: Page, category: keyof typeof CATEGORIES): Locator {
  return page
    .locator('section#dishes section')
    .filter({ has: page.getByRole('heading', { name: nameIn(CATEGORIES[category]) }) });
}

/** A category's chip above the dish list; one category's dishes show at a time. */
function chip(page: Page, category: keyof typeof CATEGORIES): Locator {
  return page
    .locator('section#dishes')
    .getByRole('tab', { name: new RegExp(`^${nameIn(CATEGORIES[category])}`) });
}

async function showCategory(page: Page, category: keyof typeof CATEGORIES) {
  await chip(page, category).click();
  await expect(chip(page, category)).toHaveAttribute('aria-selected', 'true');
}

function dishRow(page: Page, dish: keyof typeof DISHES): Locator {
  return page.locator('section#dishes li').filter({ hasText: nameIn(DISHES[dish]) });
}

function saved(page: Page, method: string, path: RegExp) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method && path.test(new URL(response.url()).pathname),
  );
}

async function addCategory(page: Page, key: keyof typeof CATEGORIES) {
  await page.getByRole('button', { name: text('menu.categories.add'), exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet
    .getByLabel(languageLabel('menu.category.name', 'en'), { exact: true })
    .fill(CATEGORIES[key].en);
  await sheet
    .getByLabel(languageLabel('menu.category.name', 'ar'), { exact: true })
    .fill(CATEGORIES[key].ar);
  await sheet.getByRole('button', { name: text('menu.category.create'), exact: true }).click();
  await expect(sheet).toBeHidden();
}

test.describe('dishes @smoke', () => {
  test('add, price, size, sell out, quick-edit, move and guard dishes', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(240_000);
    allowFailedRequests(429);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(page, `E2E Dishes ${stamp}`);
    // The restaurant's main language is the reader's (English or Arabic), its currency USD.
    await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`Dishes ${stamp}`);
    await page.getByLabel(text('createRestaurant.slug'), { exact: true }).fill(`e2e-dish-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    await page.goto(page.url().replace(/\/settings$/, '/menu'));
    await expect(page.getByText(text('menu.dishes.noCategories'))).toBeVisible();

    await addCategory(page, 'mezze');
    await addCategory(page, 'grills');
    // The first category shows; the arrow keys move between chips in reading order.
    await expect(group(page, 'mezze')).toContainText(text('menu.dishes.emptyCategory'));
    await expect(group(page, 'grills')).toHaveCount(0);
    await expectAccessible();
    await chip(page, 'mezze').focus();
    await page.keyboard.press(locale === 'ar' ? 'ArrowLeft' : 'ArrowRight');
    await expect(chip(page, 'grills')).toHaveAttribute('aria-selected', 'true');
    await expect(group(page, 'grills')).toBeVisible();
    await expect(group(page, 'mezze')).toHaveCount(0);
    await showCategory(page, 'mezze');

    // A dish with one price. Saving without a price opens the Prices tab at the problem.
    await page
      .getByRole('button', {
        name: format('menu.dishes.addTo', { category: nameIn(CATEGORIES.mezze) }),
      })
      .click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('heading', { name: text('menu.dish.newTitle') })).toBeVisible();
    await field(page, languageLabel('menu.dish.name', locale)).fill(nameIn(DISHES.hummus));
    await drawer.getByRole('button', { name: text('menu.dish.create'), exact: true }).click();
    await expect(drawer.getByRole('tab', { name: text('menu.dish.tabs.prices') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(drawer).toContainText(text('validation.price.empty'));
    const price = field(page, format('menu.dish.price', { currency: 'USD' }));
    await expect(price).toBeFocused();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    // Typed as an owner would on their keyboard: Arabic digits and the Arabic decimal point.
    await price.fill(locale === 'ar' ? '٦٫٥' : '6.5');
    let save = saved(page, 'POST', /\/items$/);
    await drawer.getByRole('button', { name: text('menu.dish.create'), exact: true }).click();
    expect((await save).status()).toBe(201);
    await expect(drawer).toBeHidden();
    await expect(dishRow(page, 'hummus')).toContainText('$6.50');
    await expect(group(page, 'mezze')).toContainText(nameIn(DISHES.hummus));

    // A dish with two sizes in Grills.
    await showCategory(page, 'grills');
    await page
      .getByRole('button', {
        name: format('menu.dishes.addTo', { category: nameIn(CATEGORIES.grills) }),
      })
      .click();
    await field(page, languageLabel('menu.dish.name', locale)).fill(nameIn(DISHES.grill));
    await drawer.getByRole('tab', { name: text('menu.dish.tabs.prices') }).click();
    await drawer.getByRole('radio', { name: text('menu.dish.sizesOption') }).click();
    const sizeOne = drawer.getByRole('group', { name: format('menu.dish.size', { number: 1 }) });
    await sizeOne
      .getByLabel(languageLabel('menu.dish.sizeName', locale), { exact: true })
      .fill(locale === 'ar' ? 'لشخص' : 'For one');
    await sizeOne.getByLabel(format('menu.dish.price', { currency: 'USD' })).fill('18');
    await drawer.getByRole('button', { name: text('menu.dish.addSize') }).click();
    const sizeTwo = drawer.getByRole('group', { name: format('menu.dish.size', { number: 2 }) });
    await sizeTwo
      .getByLabel(languageLabel('menu.dish.sizeName', locale), { exact: true })
      .fill(locale === 'ar' ? 'لشخصين' : 'For two');
    await sizeTwo.getByLabel(format('menu.dish.price', { currency: 'USD' })).fill('34');
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    save = saved(page, 'POST', /\/items$/);
    await drawer.getByRole('button', { name: text('menu.dish.create'), exact: true }).click();
    expect((await save).status()).toBe(201);
    await expect(drawer).toBeHidden();
    await expect(dishRow(page, 'grill')).toContainText('$18.00 – $34.00');

    // Sold out for now, and still so after a reload (which shows the first category again).
    await showCategory(page, 'mezze');
    await expect(chip(page, 'mezze')).toContainText('1');
    save = saved(page, 'PATCH', /\/availability$/);
    await page
      .getByRole('switch', {
        name: format('menu.dishes.availableSwitch', { name: nameIn(DISHES.hummus) }),
      })
      .click();
    expect((await save).status()).toBe(200);
    await expect(dishRow(page, 'hummus')).toContainText(text('menu.dishes.soldOut'));
    await page.reload();
    await expect(
      page.getByRole('switch', {
        name: format('menu.dishes.availableSwitch', { name: nameIn(DISHES.hummus) }),
      }),
    ).not.toBeChecked();

    // A new price in place: the row's price opens a small form.
    await dishRow(page, 'hummus')
      .getByRole('button', { name: new RegExp(nameIn(DISHES.hummus)) })
      .filter({ hasText: '$6.50' })
      .click();
    const quickPrice = dishRow(page, 'hummus').getByLabel(
      format('menu.dishes.quickPrice', { currency: 'USD' }),
    );
    await expect(quickPrice).toBeFocused();
    await quickPrice.fill('7');
    save = saved(page, 'PATCH', /\/items\/[0-9a-f-]{36}$/);
    await quickPrice.press('Enter');
    expect((await save).status()).toBe(200);
    await expect(dishRow(page, 'hummus')).toContainText('$7.00');

    // Move Hummus to Grills with the bulk bar.
    await page.getByRole('button', { name: text('menu.dishes.select') }).click();
    await page
      .getByRole('checkbox', {
        name: format('menu.dishes.selectDish', { name: nameIn(DISHES.hummus) }),
      })
      .click();
    const bar = page.getByRole('region', { name: text('menu.bulk.label') });
    await expect(bar).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await bar.getByRole('button', { name: text('menu.bulk.move') }).click();
    const moveDialog = page.getByRole('dialog');
    await moveDialog.getByRole('combobox').click();
    await page.getByRole('option', { name: nameIn(CATEGORIES.grills) }).click();
    save = saved(page, 'POST', /\/items\/bulk$/);
    await moveDialog
      .getByRole('button', { name: text('menu.bulk.confirmMove'), exact: true })
      .click();
    expect((await save).status()).toBe(200);
    await expect(group(page, 'mezze')).toContainText(text('menu.dishes.emptyCategory'));
    await page.getByRole('button', { name: text('menu.dishes.doneSelecting') }).click();
    await showCategory(page, 'grills');
    await expect(group(page, 'grills')).toContainText(nameIn(DISHES.hummus));

    // An unsaved edit is not lost by accident: closing asks first.
    await dishRow(page, 'grill')
      .getByRole('button', { name: new RegExp(`^${nameIn(DISHES.grill)}`) })
      .first()
      .click();
    await expect(drawer.getByRole('heading', { name: text('menu.dish.editTitle') })).toBeVisible();
    await field(page, languageLabel('menu.dish.name', locale)).fill('Changed');
    await page.keyboard.press('Escape');
    const discard = page.getByRole('alertdialog');
    await expect(discard).toContainText(text('unsaved.title'));
    await expectAccessible();
    await discard.getByRole('button', { name: text('unsaved.keep') }).click();
    await expect(discard).toBeHidden();
    await expect(field(page, languageLabel('menu.dish.name', locale))).toHaveValue('Changed');
    await drawer.getByRole('button', { name: text('menu.dish.cancel'), exact: true }).click();
    await discard.getByRole('button', { name: text('unsaved.discard') }).click();
    await expect(drawer).toBeHidden();
    await page.reload();
    await showCategory(page, 'grills');
    await expect(dishRow(page, 'grill')).toBeVisible();
    await expect(group(page, 'grills')).toContainText(nameIn(DISHES.hummus));
    await expect(dishRow(page, 'hummus')).toContainText('$7.00');
  });

  test('a description edit of a confirmed dish warns that allergens need confirming again', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(120_000);
    allowFailedRequests(429);
    await page.goto('/sign-in');
    await field(page, text('auth.common.email')).fill('owner@beit-tayta.test');
    await field(page, text('auth.common.password')).fill('DemoOwner!2026');
    await submitPastRateLimit(page, text('auth.signIn.submit'));
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);

    // Seeded dishes whose allergens were never confirmed say so in the list, and their category's
    // chip says so too, so a category that is not shown still warns.
    await expect(
      page.locator('section#dishes li').getByText(text('menu.dishes.needsReview')).first(),
    ).toBeVisible();
    await expect(
      page
        .locator('section#dishes')
        .getByRole('tab', { name: new RegExp(text('menu.dishes.needsReview')) })
        .first(),
    ).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // Hummus's allergens are confirmed in the seed (Beit Tayta's main language is English).
    const hummus = localeOf() === 'ar' ? 'حمّص' : 'Hummus';
    await page
      .locator('section#dishes li')
      .filter({ hasText: hummus })
      .getByRole('button', { name: new RegExp(`^${hummus}`) })
      .first()
      .click();
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('tab', { name: text('menu.dish.tabs.translations') }).click();
    await expect(drawer).toContainText(text('menu.dish.allergenHint'));
    await drawer
      .getByLabel(languageLabel('menu.dish.description', 'ar'), { exact: true })
      .fill('حمص بالطحينة');
    await expect(
      drawer.getByText(
        format('menu.dish.allergenWarning', {
          changes: text('menu.dish.allergenChange.description'),
        }),
      ),
    ).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // Nothing is saved here: the seed stays as it is for every other test.
    await page.keyboard.press('Escape');
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: text('unsaved.discard') })
      .click();
    await expect(drawer).toBeHidden();
  });
});
