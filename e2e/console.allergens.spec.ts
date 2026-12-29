import { type Locator, type Page } from '@playwright/test';

import {
  expectNoHorizontalScroll,
  field,
  format,
  localeOf,
  signUpOwner,
  text,
} from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';
import { demoShot, ownerWrites } from './group-helpers';
import { DEMO_PHASE } from './import-helpers';

/**
 * A dish's allergens (P2-T07.b, ALLERGEN_SAFETY §3) on a 360 px phone, in English (phone-console)
 * and Arabic (phone-console-ar). A new owner gives a dish all 14 statuses in the drawer, confirms
 * them with the acknowledgement, and sees a change to the ingredients ask for re-confirmation.
 * Then the matrix: a column set for the selected dish, cells changed from the keyboard, the row
 * confirmed again, and the filters.
 *
 * Then AI's suggestions (P6-T05, ADR-080), with the stand-in: asked for on the allergens page and in
 * the drawer, they choose nothing until tapped, and a diner reads nothing of them.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';

const pick = (names: { en: string; ar: string }) => names[localeOf()];
const languageLabel = (key: string, language: 'en' | 'ar') =>
  format(key, { language: text(`contentLanguage.${language}`) });

const SESAME = { en: 'Sesame', ar: 'السمسم' };
const GLUTEN = { en: 'Cereals containing gluten', ar: 'الحبوب التي تحتوي على الغلوتين' };
const CRUSTACEANS = { en: 'Crustaceans', ar: 'القشريات' };
const MOLLUSCS = { en: 'Molluscs', ar: 'الرخويات' };

const status = (name: string) => text(`allergens.status.${name}`);

function answered(page: Page, method: string, path: RegExp) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method && path.test(new URL(response.url()).pathname),
  );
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

/** The acknowledgement, then Confirm; waits for the API's answer. */
async function confirmInDialog(page: Page, summary: string) {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(summary);
  const confirm = dialog.getByRole('button', {
    name: text('allergens.confirmAction'),
    exact: true,
  });
  // Not without the acknowledgement.
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(text('allergens.confirmStatement')).check();
  const done = answered(page, 'POST', /\/items\/[0-9a-f-]{36}\/allergens\/confirm$/);
  await confirm.click();
  expect((await done).status()).toBe(200);
  await expect(dialog).toBeHidden();
}

test.describe('allergens @smoke', () => {
  test('set and confirm a dish, see it need re-confirmation, then work in the matrix', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(240_000);
    allowFailedRequests(429);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(page, `E2E Allergens ${stamp}`);
    await page
      .getByLabel(text('createRestaurant.name'), { exact: true })
      .fill(`Allergens ${stamp}`);
    await page.getByLabel(text('createRestaurant.slug'), { exact: true }).fill(`e2e-alg-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    const menuUrl = page.url().replace(/\/settings$/, '/menu');
    await page.goto(menuUrl);

    // A category and a dish.
    const category = pick({ en: 'Mezze', ar: 'مازة' });
    await page.getByRole('button', { name: text('menu.categories.add'), exact: true }).click();
    let sheet = page.getByRole('dialog');
    await sheet
      .getByLabel(languageLabel('menu.category.name', locale), { exact: true })
      .fill(category);
    await sheet.getByRole('button', { name: text('menu.category.create'), exact: true }).click();
    await expect(sheet).toBeHidden();
    const dish = pick({ en: 'Hummus', ar: 'حمص' });
    await page.getByRole('button', { name: format('menu.dishes.addTo', { category }) }).click();
    sheet = page.getByRole('dialog');
    await field(page, languageLabel('menu.dish.name', locale)).fill(dish);
    // A dish not saved yet has no allergens to set.
    await showTab(sheet, 'allergens');
    await expect(sheet).toContainText(text('allergens.newDish'));
    await showTab(sheet, 'prices');
    await field(page, format('menu.dish.price', { currency: 'USD' })).fill('5');
    let done = answered(page, 'POST', /\/items$/);
    await sheet.getByRole('button', { name: text('menu.dish.create'), exact: true }).click();
    expect((await done).status()).toBe(201);
    await expect(sheet).toBeHidden();
    const listed = page.locator('section#dishes li').filter({ hasText: dish });
    await expect(listed).toContainText(text('menu.dishes.needsReview'));

    // The Allergens tab: nothing chosen, so nothing to confirm yet.
    let drawer = await openDish(page, dish);
    await showTab(drawer, 'allergens');
    await expect(drawer).toContainText(text('allergens.state.incomplete'));
    const confirm = drawer.getByRole('button', { name: text('allergens.confirm'), exact: true });
    await expect(confirm).toBeDisabled();
    await expect(drawer).toContainText(text('allergens.chooseAll'));
    const groups = drawer.getByRole('radiogroup');
    await expect(groups).toHaveCount(14);
    // No status looks chosen before the owner chooses one.
    await expect(drawer.getByRole('radio', { checked: true })).toHaveCount(0);
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // Sesame is in the tahini; the other 13 are not present.
    for (let index = 0; index < 14; index += 1) {
      const group = groups.nth(index);
      const name = (await group.getAttribute('aria-labelledby')) ?? '';
      const label = (await drawer.locator(`[id="${name}"]`).textContent()) ?? '';
      const choice = label.startsWith(pick(SESAME)) ? 'contains' : 'free';
      await group.getByRole('radio', { name: status(choice), exact: true }).click();
    }
    await expect(drawer.getByRole('radio', { checked: true })).toHaveCount(14);
    await expect(drawer).toContainText(text('allergens.state.ready'));
    // The choices are saved as made: a reload of the page shows them.
    await expect(drawer.getByText(text('allergens.saving'))).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await confirmInDialog(
      page,
      format('allergens.confirmGroup', { status: status('contains'), allergens: pick(SESAME) }),
    );
    // Focus moves to the line that replaced the button, not to the page.
    const confirmedLine = drawer.getByText(text('allergens.state.confirmed'), { exact: true });
    await expect(confirmedLine).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expectAccessible();
    await drawer.getByRole('button', { name: text('menu.dish.close'), exact: true }).click();
    await expect(drawer).toBeHidden();
    await expect(listed).not.toContainText(text('menu.dishes.needsReview'));

    // An unsaved change to the ingredients holds the confirmation back; saving it clears it.
    drawer = await openDish(page, dish);
    await showTab(drawer, 'ingredients');
    await drawer
      .getByRole('button', { name: text('menu.dish.addIngredient'), exact: true })
      .click();
    await drawer
      .getByLabel(languageLabel('menu.dish.ingredientName', locale), { exact: true })
      .fill(pick({ en: 'Tahini', ar: 'طحينة' }));
    done = answered(page, 'PATCH', /\/items\/[0-9a-f-]{36}$/);
    await drawer.getByRole('button', { name: text('menu.dish.save'), exact: true }).click();
    expect((await done).status()).toBe(200);
    await expect(drawer).toBeHidden();
    await expect(listed).toContainText(text('menu.dishes.needsReconfirmation'));

    drawer = await openDish(page, dish);
    await showTab(drawer, 'allergens');
    await expect(drawer).toContainText(text('allergens.state.needs_reconfirmation'));
    // The statuses stay as they were; only the confirmation went.
    await expect(drawer.getByRole('radio', { checked: true })).toHaveCount(14);
    await showTab(drawer, 'basics');
    await drawer
      .getByLabel(languageLabel('menu.dish.description', locale), { exact: true })
      .fill(pick({ en: 'With pine nuts', ar: 'مع الصنوبر' }));
    await showTab(drawer, 'allergens');
    await expect(drawer).toContainText(
      format('allergens.saveFirst', { changes: text('allergens.allergenChange.description') }),
    );
    await expect(
      drawer.getByRole('button', { name: text('allergens.confirm'), exact: true }),
    ).toBeDisabled();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    // Close without saving the description.
    await drawer.getByRole('button', { name: text('menu.dish.close'), exact: true }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: text('unsaved.discard'), exact: true })
      .click();
    await expect(drawer).toBeHidden();

    // The matrix: one dish, needing confirmation.
    await page.goto(menuUrl.replace(/\/menu$/, '/allergens'));
    await expect(
      page.getByRole('heading', { name: text('nav.allergens'), level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByText(format('allergens.matrix.counts', { confirmed: 0, dishes: 1 })),
    ).toBeVisible();
    const grid = page.getByRole('grid', { name: text('allergens.matrix.gridLabel') });
    await expect(grid).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    const cell = (allergen: { en: string; ar: string }, value: string) =>
      grid.getByRole('button', {
        name: format('allergens.matrix.cell', {
          dish,
          allergen: pick(allergen),
          status: status(value),
        }),
        exact: true,
      });

    // A column for the selected dishes: molluscs may contain traces.
    await grid
      .getByRole('checkbox', { name: format('allergens.matrix.selectDish', { dish }) })
      .check();
    await page.getByRole('combobox', { name: text('allergens.matrix.bulkAllergen') }).click();
    await page.getByRole('option', { name: pick(MOLLUSCS), exact: true }).click();
    await page.getByRole('combobox', { name: text('allergens.matrix.bulkStatus') }).click();
    await page.getByRole('option', { name: status('may_contain'), exact: true }).click();
    done = answered(page, 'POST', /\/allergens\/bulk-set$/);
    await page
      .getByRole('button', { name: text('allergens.matrix.bulkApply'), exact: true })
      .click();
    expect((await done).status()).toBe(200);
    await expect(cell(MOLLUSCS, 'may_contain')).toBeVisible();

    // From the keyboard: one tab stop, arrows move (mirrored in Arabic), Enter changes a cell.
    await cell(GLUTEN, 'free').focus();
    await page.keyboard.press(locale === 'ar' ? 'ArrowLeft' : 'ArrowRight');
    await expect(cell(CRUSTACEANS, 'free')).toBeFocused();
    await expect(cell(CRUSTACEANS, 'free')).toHaveAttribute('tabindex', '0');
    await expect(cell(GLUTEN, 'free')).toHaveAttribute('tabindex', '-1');
    // Not present → not known → contains → may contain → not present.
    await page.keyboard.press('Enter');
    await expect(cell(CRUSTACEANS, 'unknown')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press(' ');
    await page.keyboard.press('Enter');
    await expect(cell(CRUSTACEANS, 'free')).toBeFocused();

    // The row's Confirm, at the row's end.
    await page.keyboard.press('End');
    const rowConfirm = grid.getByRole('button', {
      name: format('allergens.confirmFor', { name: dish }),
    });
    await expect(rowConfirm).toBeFocused();
    await page.keyboard.press('Enter');
    await confirmInDialog(
      page,
      format('allergens.confirmGroup', {
        status: status('may_contain'),
        allergens: pick(MOLLUSCS),
      }),
    );
    await expect(
      page.getByText(format('allergens.matrix.counts', { confirmed: 1, dishes: 1 })),
    ).toBeVisible();
    await expect(grid).toContainText(text('allergens.matrix.rowConfirmed'));
    // Focus stays in the grid, on the row's last allergen.
    await expect(cell(MOLLUSCS, 'may_contain')).toBeFocused();

    // Filters.
    await page
      .getByRole('button', {
        name: text('allergens.matrix.filters.needs_confirmation'),
        exact: true,
      })
      .click();
    await expect(page.getByText(text('allergens.matrix.emptyFilter'))).toBeVisible();
    await page
      .getByRole('button', { name: text('allergens.matrix.filters.confirmed'), exact: true })
      .click();
    await expect(grid).toContainText(dish);
    await expectAccessible();
    await expectNoHorizontalScroll(page);
  });

  test('AI suggests, the owner taps, and the diner still reads "not confirmed"', async ({
    page,
    context,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(240_000);
    allowFailedRequests(429);
    const stamp = `${localeOf()}-${String(Date.now())}`;
    const slug = `e2e-sug-${stamp}`;
    await signUpOwner(page, `E2E Suggestions ${stamp}`);
    const { id: rid } = await ownerWrites<{ id: string }>(context, 'post', '/v1/restaurants', {
      name: { en: `Suggestions ${stamp}` },
      slug,
    });
    const base = `/v1/restaurants/${rid}`;
    await ownerWrites(context, 'patch', base, {
      defaultLocale: localeOf(),
      enabledLocales: ['en', 'ar'],
    });
    const { id: categoryId } = await ownerWrites<{ id: string }>(
      context,
      'post',
      `${base}/categories`,
      { name: { en: 'Mezze', ar: 'مازة' } },
    );
    const hummus = { en: 'Hummus', ar: 'حمص' };
    const shrimp = { en: 'Grilled shrimp', ar: 'قريدس مشوي' };
    await ownerWrites(context, 'post', `${base}/items`, {
      categoryId,
      name: hummus,
      description: { en: 'With tahini', ar: 'مع طحينة' },
      basePriceMinor: 500,
    });
    await ownerWrites(context, 'post', `${base}/items`, {
      categoryId,
      name: shrimp,
      basePriceMinor: 1_500,
    });
    const startsWith = (words: string) => new RegExp(`^${words}`);
    const suggested = `${text('allergens.suggestionSource.ai')}: ${status('contains')}`;

    // The allergens page: every dish that is not confirmed is asked about.
    await page.goto(`/r/${rid}/allergens`);
    const grid = page.getByRole('grid', { name: text('allergens.matrix.gridLabel') });
    await expect(grid).toBeVisible();
    await expect(page.getByText(text('allergens.suggest.hint'))).toBeVisible();
    await page.getByRole('button', { name: startsWith(text('allergens.suggest.action')) }).click();
    const list = page.locator('section').filter({ hasText: text('allergens.suggest.listIntro') });
    await expect(list).toBeVisible({ timeout: 30_000 });
    const sesame = list
      .getByRole('group', { name: pick(hummus) })
      .getByRole('button', { name: startsWith(pick(SESAME)) });
    await expect(sesame).toContainText(suggested);
    const crustaceans = list
      .getByRole('group', { name: pick(shrimp) })
      .getByRole('button', { name: startsWith(pick(CRUSTACEANS)) });
    await expect(crustaceans).toContainText(suggested);
    // Nothing is chosen: all 28 cells still wait for the owner.
    const chosen = (dish: { en: string; ar: string }, allergen: { en: string; ar: string }) =>
      grid.getByRole('button', {
        name: format('allergens.matrix.cell', {
          dish: pick(dish),
          allergen: pick(allergen),
          status: status('contains'),
        }),
        exact: true,
      });
    await expect(chosen(hummus, SESAME)).toHaveCount(0);
    await expect(chosen(shrimp, CRUSTACEANS)).toHaveCount(0);
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await demoShot(page, DEMO_PHASE, 'allergen-suggestions', { fullPage: true });

    // A tap uses one; the focus moves to the one that is left.
    let done = answered(page, 'PUT', /\/items\/[0-9a-f-]{36}\/allergens$/);
    await crustaceans.click();
    expect((await done).status()).toBe(200);
    await expect(chosen(shrimp, CRUSTACEANS)).toHaveCount(1);
    await expect(crustaceans).toHaveCount(0);
    await expect(sesame).toBeFocused();

    // The dish drawer: the same suggestion beside its row, and no status that looks chosen.
    await page.goto(`/r/${rid}/menu`);
    const drawer = await openDish(page, pick(hummus));
    await showTab(drawer, 'allergens');
    const row = drawer.getByRole('radiogroup', { name: startsWith(pick(SESAME)) });
    await expect(drawer.getByRole('radio', { checked: true })).toHaveCount(0);
    const chip = drawer.getByRole('button', {
      name: format('allergens.useSuggestion', { allergen: pick(SESAME) }),
      exact: true,
    });
    await expect(chip).toContainText(suggested);
    // Asking for this dish alone brings the same answer, and still chooses nothing.
    const ask = drawer.getByRole('button', { name: text('allergens.suggest.action'), exact: true });
    await ask.click();
    await expect(ask).toHaveAttribute('aria-disabled', 'true');
    await expect(ask).toHaveAttribute('aria-disabled', 'false', { timeout: 30_000 });
    await expect(chip).toBeVisible();
    await expect(drawer.getByRole('radio', { checked: true })).toHaveCount(0);
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await demoShot(page, DEMO_PHASE, 'allergen-suggestion-in-a-dish');
    done = answered(page, 'PUT', /\/items\/[0-9a-f-]{36}\/allergens$/);
    await chip.click();
    expect((await done).status()).toBe(200);
    await expect(row.getByRole('radio', { name: status('contains'), exact: true })).toBeFocused();
    await expect(drawer.getByRole('radio', { checked: true })).toHaveCount(1);
    await expect(chip).toHaveCount(0);
    // One accepted suggestion is not a confirmed dish.
    await expect(drawer).toContainText(text('allergens.state.incomplete'));

    // A diner reads only that the dish is not confirmed: no "contains", and no suggestion.
    await ownerWrites(context, 'post', `${base}/menu/publish`, {});
    await page.goto(`${DINER_URL}/r/${slug}`);
    await page
      .getByRole('link', { name: pick(hummus) })
      .first()
      .click();
    const allergens = page.getByRole('dialog').getByTestId('dish-allergens');
    await expect(allergens).toHaveAttribute('data-kind', 'never');
    await expect(allergens.getByTestId('allergens-never')).toHaveText(dinerText('allergens.never'));
    await expect(allergens.getByTestId('allergen-group')).toHaveCount(0);
    await expect(page.getByRole('dialog')).not.toContainText(pick(SESAME));
  });
});
