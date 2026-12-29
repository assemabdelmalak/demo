import { mkdirSync } from 'node:fs';

import { type Locator, type Page } from '@playwright/test';

import {
  API_URL,
  expectNoHorizontalScroll,
  format,
  formatCount,
  localeOf,
  text,
} from './console-helpers';
import { expect, test } from './fixtures';
import { ownerWrites, pick } from './group-helpers';
import { openImport } from './import-helpers';

/**
 * Translations on the menu page (P6-T04.b, ADR-079), at 360 px in English and Arabic and on a tablet. The
 * worker's stand-in translates. A menu typed in one language is filled in the other; what AI wrote is
 * called right, corrected and made again; a dish with confirmed allergens waits for a question; the
 * owner's own words are used. Needs what `console.import.spec.ts` needs.
 */

const MEZZA = { en: 'Mezza', ar: 'مازة' };
const HUMMUS = { en: 'Hummus', ar: 'حمص' };
const LABNEH = { en: 'Labneh', ar: 'لبنة' };
const FATTEH = { en: 'Fatteh', ar: 'فتة' };

interface Dish {
  id: string;
  name: Record<string, string>;
  ingredients: { name: Record<string, string> }[];
  translationMeta: Record<string, Record<string, string>>;
  allergensConfirmedAt: string | null;
}

const other = () => (localeOf() === 'ar' ? 'en' : 'ar');
const section = (page: Page) => page.locator('section#translations');
const toCheck = (page: Page) => section(page).locator('li[data-to-check]');
const missing = (within: Locator) => within.getByTestId('translate-missing');
const button = (within: Locator, name: string) => within.getByRole('button', { name, exact: true });
/** "Looks right: Hummus, Arabic", whatever the name. */
const looksRight = (within: Locator) => within.locator('button[data-check]');

/** Temporary: CI prints these pictures into its log. */
async function look(page: Page, name: string, fullPage = true) {
  const folder = 'test-results/new-references/e2e/look';
  mkdirSync(folder, { recursive: true });
  await page.screenshot({
    path: `${folder}/${test.info().project.name}-${name}.png`,
    scale: 'css',
    fullPage,
    animations: 'disabled',
  });
}

test.describe('translations @smoke', () => {
  test('fills what is missing, and a person checks it', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(150_000);
    allowFailedRequests(429);
    const main = localeOf();
    const rid = await openImport(page, 'Words');
    const base = `/v1/restaurants/${rid}`;
    const owner = page.context();
    const own = (name: { en: string; ar: string }) => ({ [main]: pick(name) });
    const category = await ownerWrites<{ id: string }>(owner, 'post', `${base}/categories`, {
      name: own(MEZZA),
    });
    const hummus = await ownerWrites<Dish>(owner, 'post', `${base}/items`, {
      categoryId: category.id,
      name: own(HUMMUS),
      description: own({
        en: 'Chickpeas, tahini and lemon',
        ar: 'خضار، خبز محمّص، دبس رمان',
      }),
      variants: [
        { name: own({ en: 'Small', ar: 'صغير' }), priceMinor: 300, isDefault: true },
        { name: own({ en: 'Large', ar: 'كبير' }), priceMinor: 500, isDefault: false },
      ],
    });
    const labneh = await ownerWrites<Dish>(owner, 'post', `${base}/items`, {
      categoryId: category.id,
      name: own(LABNEH),
      basePriceMinor: 400,
      ingredients: [
        { name: own({ en: 'Strained yoghurt', ar: 'لبن مصفّى' }), isKey: true, isRemovable: false },
      ],
    });
    const readDish = async (id: string) =>
      (await (await page.request.get(`${API_URL}${base}/items/${id}`)).json()) as Dish;
    const allergens = (await (
      await page.request.get(`${API_URL}${base}/items/${labneh.id}/allergens`)
    ).json()) as { allergens: { allergen: string }[] };
    const { basisHash } = await ownerWrites<{ basisHash: string }>(
      owner,
      'put',
      `${base}/items/${labneh.id}/allergens`,
      {
        statuses: Object.fromEntries(
          allergens.allergens.map(({ allergen }) => [
            allergen,
            allergen === 'milk' ? 'contains' : 'free',
          ]),
        ),
      },
    );
    await ownerWrites(owner, 'post', `${base}/items/${labneh.id}/allergens/confirm`, {
      acknowledgement: true,
      basisHash,
    });

    // The category, Hummus with its description and two sizes, and Labneh's name; its ingredient waits.
    await page.goto(`/r/${rid}/menu`);
    const menuWide = missing(section(page));
    await expect(menuWide).toContainText(formatCount('translation.missing.count', 6));
    await expect(menuWide).toContainText(formatCount('translation.missing.waiting', 1));
    await expect(section(page)).toContainText(formatCount('translation.check.title', 0));
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await look(page, '1-missing');
    await button(menuWide, text('translation.missing.action')).click();
    await expect(menuWide).toContainText(formatCount('translation.missing.done', 6), {
      timeout: 30_000,
    });
    await expect(button(menuWide, text('translation.missing.action'))).toHaveCount(0);
    // The button is gone, and the focus is where the answer stands.
    await expect(menuWide.getByRole('status').first()).toBeFocused();
    await expect(section(page)).toContainText(formatCount('translation.check.title', 3));
    await expect(toCheck(page)).toHaveCount(3);
    const row = page.locator('section#dishes li').first();
    await expect(row).toContainText(text('translation.machine'));
    await expect(page.locator('section#categories li').first()).toContainText(
      text('translation.machine'),
    );
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    await look(page, '2-to-check');
    // The category's is right: its mark goes, also after a reload, and the focus moves on.
    await looksRight(toCheck(page).first()).focus();
    await page.keyboard.press('Enter');
    await expect(toCheck(page)).toHaveCount(2);
    await expect(looksRight(toCheck(page).first())).toBeFocused();
    await page.reload();
    await expect(toCheck(page)).toHaveCount(2);
    await expect(page.locator('section#categories li').first()).not.toContainText(
      text('translation.machine'),
    );

    // Hummus' name is not: corrected in its drawer, it is the owner's, and only the rest keeps the mark.
    const hummusEntry = toCheck(page).first();
    await hummusEntry
      .getByRole('button', { name: new RegExp(`^${text('translation.check.edit')}: `) })
      .click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByTestId('translation-notes')).toContainText(
      text('translation.check.inDrawer'),
    );
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await look(page, '3-drawer', false);
    const nameIn = (locale: 'en' | 'ar') =>
      drawer.getByLabel(format('menu.dish.name', { language: text(`contentLanguage.${locale}`) }), {
        exact: true,
      });
    const save = async () => {
      await button(drawer, text('menu.dish.save')).click();
      await expect(drawer).toBeHidden();
    };
    await nameIn(other()).fill(HUMMUS[other()]);
    await expect(missing(drawer)).toContainText(text('translation.missing.none'));
    await save();
    expect((await readDish(hummus.id)).translationMeta).toEqual({
      description: { [other()]: 'machine' },
      variants: { [other()]: 'machine' },
    });
    await expect(toCheck(page)).toHaveCount(2);

    // "Looks right" in the drawer takes the rest.
    await hummusEntry
      .getByRole('button', { name: new RegExp(`^${text('translation.check.edit')}: `) })
      .click();
    await looksRight(drawer).click();
    await expect(looksRight(drawer)).toHaveCount(0);
    await expect(drawer.getByTestId('translation-notes')).toBeFocused();
    expect((await readDish(hummus.id)).translationMeta).toEqual({});
    await button(drawer, text('menu.dish.close')).click();
    await expect(drawer).toBeHidden();

    // Labneh's ingredient: asked first, as its allergens have to be confirmed again.
    await expect(toCheck(page)).toHaveCount(1);
    await button(menuWide, text('translation.missing.waitingAction')).click();
    const question = page.getByRole('alertdialog');
    await expect(question).toContainText(formatCount('translation.missing.confirmDescription', 1));
    await expectAccessible();
    await look(page, '4-question', false);
    await button(question, text('translation.missing.confirmCancel')).click();
    await expect(question).toBeHidden();
    expect((await readDish(labneh.id)).allergensConfirmedAt).not.toBeNull();
    await button(menuWide, text('translation.missing.waitingAction')).click();
    await button(question, text('translation.missing.confirmAction')).click();
    await expect(menuWide).toContainText(formatCount('translation.missing.done', 1), {
      timeout: 30_000,
    });
    await expect(button(menuWide, text('translation.missing.waitingAction'))).toHaveCount(0);
    const translated = await readDish(labneh.id);
    expect(translated.allergensConfirmedAt).toBeNull();
    expect(translated.ingredients[0]?.name[other()]).toBeTruthy();
    await expect(
      page
        .locator('section#dishes li')
        .filter({ hasText: text('menu.dishes.needsReconfirmation') }),
    ).toHaveCount(1);

    // The dish is renamed: its old translation is pointed out, emptied, and made again with the owner's
    // own words.
    await section(page)
      .getByRole('link', { name: text('translation.glossary.link') })
      .click();
    await expect(page).toHaveURL(new RegExp(`/r/${rid}/menu/glossary$`));
    await expect(page.getByText(text('translation.glossary.empty'))).toBeVisible();
    const add = page.getByRole('button', { name: text('translation.glossary.add'), exact: true });
    const word = (number: number, locale: 'en' | 'ar') =>
      page
        .getByRole('group', { name: format('translation.glossary.word', { number }) })
        .getByLabel(
          format('translation.glossary.in', { language: text(`contentLanguage.${locale}`) }),
          { exact: true },
        );
    const saveWords = page.getByRole('button', {
      name: text('translation.glossary.save'),
      exact: true,
    });
    await add.click();
    await word(1, 'en').fill(FATTEH.en);
    await word(1, 'ar').fill(FATTEH.ar);
    await add.click();
    await word(2, 'en').fill(FATTEH.en.toLowerCase());
    await saveWords.click();
    await expect(page.getByText(text('validation.glossaryTerm.custom'))).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await look(page, '5-words');
    await page
      .getByRole('button', { name: format('translation.glossary.remove', { number: 2 }) })
      .click();
    await saveWords.click();
    await expect(page.getByText(text('translation.glossary.saved')).first()).toBeVisible();
    await page.reload();
    await expect(word(1, 'ar')).toHaveValue(FATTEH.ar);

    await page.goto(`/r/${rid}/menu`);
    await toCheck(page)
      .first()
      .getByRole('button', { name: new RegExp(`^${text('translation.check.edit')}: `) })
      .click();
    await drawer.getByRole('tab', { name: text('menu.dish.tabs.basics'), exact: true }).click();
    await nameIn(main).fill(pick(FATTEH));
    const language = text(`contentLanguage.${other()}`);
    await expect(drawer).toContainText(format('translation.outdated.name', { language }));
    await look(page, '6-outdated', false);
    await button(drawer, format('translation.outdated.empty.name', { language })).click();
    await expect(drawer).not.toContainText(format('translation.outdated.name', { language }));
    await save();
    await page
      .locator('section#dishes li')
      .filter({ hasText: pick(FATTEH) })
      .getByRole('button', { name: format('menu.dishes.actions', { name: pick(FATTEH) }) })
      .click();
    await page
      .getByRole('menuitem', { name: text('menu.dishes.editTranslations'), exact: true })
      .click();
    await button(missing(drawer), text('translation.missing.action')).click();
    await expect(missing(drawer)).toContainText(formatCount('translation.missing.done', 1), {
      timeout: 30_000,
    });
    // The open drawer has the new word, with nothing left to save.
    await expect(nameIn(other())).toHaveValue(FATTEH[other()]);
    await button(drawer, text('menu.dish.close')).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });
});
