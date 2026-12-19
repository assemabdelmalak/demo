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
 * Groups of options (P2-T05) and ingredients (P2-T06) on a 360 px phone, in English
 * (phone-console) and Arabic (phone-console-ar). A new owner makes a group, is stopped by its
 * rules, confirms the allergens one option adds, gives a dish ingredients and the group, then
 * deletes the group. In the seeded restaurant, changing the ingredients or the options of a dish
 * whose allergens are confirmed warns that they will need confirming again, and switching off
 * the last option of a required group names the dishes diners could no longer order (P4-T09.c;
 * nothing is saved).
 */

const pick = (names: { en: string; ar: string }) => names[localeOf()];
const languageLabel = (key: string, language: 'en' | 'ar') =>
  format(key, { language: text(`contentLanguage.${language}`) });

const GROUP = { en: 'Add cheese', ar: 'أضف جبنة' };
const AKKAWI = { en: 'Akkawi', ar: 'عكاوي' };
const ZAATAR = { en: 'Zaatar', ar: 'زعتر' };
const CHICKPEAS = { en: 'Chickpeas', ar: 'حبوب الحمص' };
const TAHINI = { en: 'Tahini', ar: 'طحينة' };
const MILK = { en: 'Milk', ar: 'الحليب ومشتقاته' };

function saved(page: Page, method: string, path: RegExp) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method && path.test(new URL(response.url()).pathname),
  );
}

/** A numbered option or ingredient: a fieldset named by its legend. */
function row(scope: Locator, key: string, number: number): Locator {
  return scope.getByRole('group', { name: format(key, { number }), exact: true });
}

async function openDish(page: Page, name: string): Promise<Locator> {
  await page
    .locator('section#dishes li')
    .filter({ hasText: name })
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .first()
    .click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('heading', { name: text('menu.dish.editTitle') })).toBeVisible();
  return drawer;
}

async function showTab(drawer: Locator, tab: string) {
  const trigger = drawer.getByRole('tab', { name: text(`menu.dish.tabs.${tab}`), exact: true });
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-selected', 'true');
}

test.describe('options and ingredients @smoke', () => {
  test('make a group of options, confirm an option, give a dish ingredients and options', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(240_000);
    allowFailedRequests(429);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(page, `E2E Options ${stamp}`);
    // The restaurant's main language is the reader's (English or Arabic), its currency USD.
    await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`Options ${stamp}`);
    await page.getByLabel(text('createRestaurant.slug'), { exact: true }).fill(`e2e-opt-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    await page.goto(page.url().replace(/\/settings$/, '/menu'));

    const options = page.locator('section#options');
    await expect(options).toContainText(text('menu.options.empty'));

    // A category and a dish to put the group on.
    await page.getByRole('button', { name: text('menu.categories.add'), exact: true }).click();
    let sheet = page.getByRole('dialog');
    await sheet
      .getByLabel(languageLabel('menu.category.name', locale), { exact: true })
      .fill(pick({ en: 'Mezze', ar: 'مازة' }));
    await sheet.getByRole('button', { name: text('menu.category.create'), exact: true }).click();
    await expect(sheet).toBeHidden();
    const dish = pick({ en: 'Hummus', ar: 'حمص' });
    await page
      .getByRole('button', {
        name: format('menu.dishes.addTo', { category: pick({ en: 'Mezze', ar: 'مازة' }) }),
      })
      .click();
    await field(page, languageLabel('menu.dish.name', locale)).fill(dish);
    await showTab(sheet, 'prices');
    await field(page, format('menu.dish.price', { currency: 'USD' })).fill('5');
    let save = saved(page, 'POST', /\/items$/);
    await sheet.getByRole('button', { name: text('menu.dish.create'), exact: true }).click();
    expect((await save).status()).toBe(201);
    await expect(sheet).toBeHidden();

    // A new group starts optional, one option at most, with one empty option.
    await options.getByRole('button', { name: text('menu.options.add'), exact: true }).click();
    sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('heading', { name: text('menu.group.newTitle') })).toBeVisible();
    await expect(sheet).toContainText(text('menu.group.rule.optionalOne'));
    // The group's own name is the first "Name in …" field; each option's is inside its fieldset.
    await sheet
      .getByLabel(languageLabel('menu.group.name', locale), { exact: true })
      .first()
      .fill(pick(GROUP));
    const first = row(sheet, 'menu.group.option', 1);
    await first
      .getByLabel(languageLabel('menu.group.optionName', locale), { exact: true })
      .fill(pick(AKKAWI));
    await first.getByLabel(format('menu.group.extraPrice', { currency: 'USD' })).fill('1.5');
    await first.getByRole('button', { name: pick(MILK), exact: true }).click();
    await expect(first.getByRole('button', { name: pick(MILK), exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(first).toContainText(text('menu.group.impactSaveFirst'));
    await sheet.getByRole('button', { name: text('menu.group.addOption'), exact: true }).click();
    const second = row(sheet, 'menu.group.option', 2);
    await second
      .getByLabel(languageLabel('menu.group.optionName', locale), { exact: true })
      .fill(pick(ZAATAR));

    // The rules: diners must be able to pick at least one, and no more are chosen at first than
    // they may pick.
    const most = sheet.getByLabel(text('menu.group.maxSelect'), { exact: true });
    await most.fill('0');
    await sheet.getByRole('button', { name: text('menu.group.create'), exact: true }).click();
    await expect(sheet).toContainText(text('validation.selectCount.too_small'));
    await expect(most).toBeFocused();
    await most.fill('1');
    await first.getByLabel(text('menu.group.isDefault'), { exact: true }).check();
    await second.getByLabel(text('menu.group.isDefault'), { exact: true }).check();
    await sheet.getByRole('button', { name: text('menu.group.create'), exact: true }).click();
    await expect(sheet.getByRole('alert')).toContainText(
      text('validation.options.too_many_defaults'),
    );
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await most.fill('2');
    save = saved(page, 'POST', /\/modifier-groups$/);
    await sheet.getByRole('button', { name: text('menu.group.create'), exact: true }).click();
    expect((await save).status()).toBe(201);
    await expect(sheet).toBeHidden();
    await expect(options).toContainText(pick(GROUP));
    await expect(options).toContainText(format('menu.options.rule.optionalUpTo', { max: 2 }));

    // An option's allergens are confirmed on their own, once saved, with an acknowledgement.
    await options
      .getByRole('button', { name: format('menu.options.edit', { name: pick(GROUP) }) })
      .click();
    await expect(first).toContainText(text('menu.group.impactNotConfirmed'));
    await first
      .getByRole('button', { name: format('menu.group.confirmImpact', { name: pick(AKKAWI) }) })
      .click();
    const confirm = page.getByRole('alertdialog');
    await expect(
      confirm.getByRole('heading', {
        name: format('menu.group.confirmTitle', { name: pick(AKKAWI) }),
      }),
    ).toBeVisible();
    await expect(confirm).toContainText(
      format('menu.group.confirmAdds', { allergens: pick(MILK) }),
    );
    const confirmButton = confirm.getByRole('button', {
      name: text('menu.group.confirm'),
      exact: true,
    });
    // Not without the acknowledgement.
    await expect(confirmButton).toBeDisabled();
    await expectAccessible();
    await confirm.getByLabel(text('menu.group.confirmStatement')).check();
    save = saved(page, 'POST', /\/modifier-options\/[0-9a-f-]{36}\/confirm-allergens$/);
    await confirmButton.click();
    expect((await save).status()).toBe(200);
    await expect(confirm).toBeHidden();
    // Focus moves to the line that replaced the button, not to the page.
    await expect(first.getByText(text('menu.group.impactConfirmed'))).toBeFocused();
    // Zaatar adds nothing, but that too is the owner's to confirm.
    await expect(second).toContainText(text('menu.group.impactNotConfirmed'));
    // (Escape would first dismiss the "confirmed" message: the newest layer closes first.)
    await sheet.getByRole('button', { name: text('menu.group.close'), exact: true }).click();
    await expect(sheet).toBeHidden();

    // Ingredients, in order: the second is moved up with its button, from the keyboard.
    let drawer = await openDish(page, dish);
    await showTab(drawer, 'ingredients');
    await expect(drawer).toContainText(text('menu.dish.noIngredients'));
    const addIngredient = drawer.getByRole('button', {
      name: text('menu.dish.addIngredient'),
      exact: true,
    });
    await addIngredient.click();
    await row(drawer, 'menu.dish.ingredient', 1)
      .getByLabel(languageLabel('menu.dish.ingredientName', locale), { exact: true })
      .fill(pick(CHICKPEAS));
    await addIngredient.click();
    const tahini = row(drawer, 'menu.dish.ingredient', 2);
    await tahini
      .getByLabel(languageLabel('menu.dish.ingredientName', locale), { exact: true })
      .fill(pick(TAHINI));
    await tahini.getByLabel(text('menu.dish.isRemovable'), { exact: true }).check();
    await tahini
      .getByRole('button', { name: format('menu.dish.moveUp', { name: pick(TAHINI) }) })
      .focus();
    await page.keyboard.press('Enter');
    await expect(
      row(drawer, 'menu.dish.ingredient', 1).getByLabel(
        languageLabel('menu.dish.ingredientName', locale),
        { exact: true },
      ),
    ).toHaveValue(pick(TAHINI));
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // The group goes on the dish from its Options tab.
    await showTab(drawer, 'options');
    await expect(drawer).toContainText(text('menu.dish.groupsNone'));
    await drawer
      .getByRole('button', { name: format('menu.dish.putOn', { name: pick(GROUP) }) })
      .click();
    await expect(
      drawer.getByRole('button', { name: format('menu.dish.takeOff', { name: pick(GROUP) }) }),
    ).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    save = saved(page, 'PATCH', /\/items\/[0-9a-f-]{36}$/);
    await drawer.getByRole('button', { name: text('menu.dish.save'), exact: true }).click();
    expect((await save).status()).toBe(200);
    await expect(drawer).toBeHidden();

    // Both are kept.
    drawer = await openDish(page, dish);
    await showTab(drawer, 'ingredients');
    const firstIngredient = row(drawer, 'menu.dish.ingredient', 1);
    await expect(
      firstIngredient.getByLabel(languageLabel('menu.dish.ingredientName', locale), {
        exact: true,
      }),
    ).toHaveValue(pick(TAHINI));
    await expect(
      firstIngredient.getByLabel(text('menu.dish.isRemovable'), { exact: true }),
    ).toBeChecked();
    await showTab(drawer, 'options');
    await expect(
      drawer.getByRole('button', { name: format('menu.dish.takeOff', { name: pick(GROUP) }) }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    // Deleting the group takes it off its dish.
    await options
      .getByRole('button', { name: format('menu.options.delete', { name: pick(GROUP) }) })
      .click();
    const remove = page.getByRole('alertdialog');
    await expect(
      remove.getByRole('heading', {
        name: format('menu.options.deleteTitle', { name: pick(GROUP) }),
      }),
    ).toBeVisible();
    await expectAccessible();
    save = saved(page, 'DELETE', /\/modifier-groups\/[0-9a-f-]{36}$/);
    await remove
      .getByRole('button', { name: text('menu.options.confirmDelete'), exact: true })
      .click();
    expect((await save).status()).toBe(204);
    await expect(remove).toBeHidden();
    await expect(options).toContainText(text('menu.options.empty'));
    drawer = await openDish(page, dish);
    await showTab(drawer, 'options');
    await expect(drawer).toContainText(text('menu.dish.noGroups'));
  });

  test('changing the ingredients or options of a confirmed dish warns about its allergens', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(120_000);
    allowFailedRequests(429);
    const locale = localeOf();
    await page.goto('/sign-in');
    await field(page, text('auth.common.email')).fill('owner@beit-tayta.test');
    await field(page, text('auth.common.password')).fill('DemoOwner!2026');
    await submitPastRateLimit(page, text('auth.signIn.submit'));
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);

    // The seeded groups, with the options whose allergen impact the owner never confirmed.
    const options = page.locator('section#options');
    for (const name of [
      { en: 'Add protein', ar: 'أضف بروتين' },
      { en: 'Side', ar: 'الطبق الجانبي' },
      { en: 'Extra toum', ar: 'ثوم إضافي' },
      { en: 'Bread', ar: 'خبز' },
      { en: 'Sugar', ar: 'السكر' },
    ]) {
      await expect(options).toContainText(pick(name));
    }
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // Hummus's allergens are confirmed in the seed; it has the Bread group.
    const drawer = await openDish(page, pick({ en: 'Hummus', ar: 'حمّص' }));
    const warning = (...changes: ('ingredients' | 'options')[]) =>
      format('menu.dish.allergenWarning', {
        changes: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
          changes.map((change) => text(`menu.dish.allergenChange.${change}`)),
        ),
      });
    await showTab(drawer, 'ingredients');
    await row(drawer, 'menu.dish.ingredient', 1)
      .getByLabel(text('menu.dish.isRemovable'), { exact: true })
      .click();
    await expect(drawer.getByText(warning('ingredients'))).toBeVisible();
    await showTab(drawer, 'options');
    const bread = pick({ en: 'Bread', ar: 'خبز' });
    await drawer
      .getByRole('button', { name: format('menu.dish.takeOff', { name: bread }) })
      .click();
    await expect(drawer.getByText(warning('ingredients', 'options'))).toBeVisible();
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

  test('switching off the last option of a required group warns which dishes diners lose (P4-T09.c)', async ({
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

    // The seeded Side group: diners must choose exactly one, Fries or Salad, on three grills.
    const side = pick({ en: 'Side', ar: 'الطبق الجانبي' });
    await page
      .locator('section#options')
      .getByRole('button', { name: format('menu.options.edit', { name: side }) })
      .click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('heading', { name: text('menu.group.editTitle') })).toBeVisible();
    const available = (number: number) =>
      row(sheet, 'menu.group.option', number).getByRole('switch', {
        name: text('menu.group.isAvailable'),
      });
    const warning = sheet.getByTestId('no-choice-left');

    // One option off still leaves one to choose.
    await available(1).click();
    await expect(available(1)).not.toBeChecked();
    await expect(warning).toBeHidden();
    // The last one off: the warning names the dishes, before anything is saved.
    await available(2).click();
    await expect(warning).toBeVisible();
    await expect(warning).toContainText(text('menu.group.noChoiceLeft'));
    for (const dish of [
      { en: 'Shish taouk plate', ar: 'صحن شيش طاووق' },
      { en: 'Kafta plate', ar: 'صحن كفتة' },
      { en: 'Mixed grill', ar: 'مشاوي مشكّلة' },
    ]) {
      await expect(warning).toContainText(pick(dish));
    }
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    // One back on, and the warning goes.
    await available(1).click();
    await expect(warning).toBeHidden();

    // Nothing is saved here: the seed stays as it is for every other test.
    await page.keyboard.press('Escape');
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: text('unsaved.discard') })
      .click();
    await expect(sheet).toBeHidden();
  });
});
