import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { type Page } from '@playwright/test';

import {
  API_URL,
  expectNoHorizontalScroll,
  format,
  formatCount,
  localeOf,
  text,
} from './console-helpers';
import { expect, test } from './fixtures';
import { chooser, openImport, photo, read, startButton } from './import-helpers';

/**
 * From a photo to the published menu (P6-T03.c, ADR-078), at 360 px in English and Arabic and on a tablet.
 * The worker's stand-in reads the photo as its small menu of 8 dishes in two categories, Labneh and Vine
 * leaves flagged. Needs what `console.import.spec.ts` needs, and the diner app.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';

interface Draft {
  importId: string;
  version: number;
  categories: { id: string; name: Record<string, string> }[];
}

/** Temporary: printed into the job's log, to be looked at (scripts/visual-references.mjs). */
async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(400);
  await page.screenshot({
    fullPage: true,
    path: `test-results/new-references/e2e/${test.info().project.name}-${name}.png`,
  });
}

const review = (key: string) => text(`imports.review.${key}`);
const applied = (page: Page) => page.getByTestId('import-applied');
const headers = (page: Page) => ({
  origin: new URL(page.url()).origin,
  'idempotency-key': randomUUID(),
});

/** What the diner's page says in this language. */
function dinerText(locale: 'en' | 'ar', key: 'notConfirmed' | 'never'): string {
  const { allergens } = JSON.parse(
    readFileSync(new URL(`../apps/diner/messages/${locale}.json`, import.meta.url), 'utf8'),
  ) as { allergens: Record<string, string> };
  return allergens[key] ?? '';
}

/** "Add the 6 accepted dishes to your menu", whatever the number. */
const addButton = (page: Page) =>
  read(page)
    .getByRole('button', {
      name: localeOf() === 'ar' ? /^أضف .*إلى قائمتك$/ : /^Add .* to your menu$/,
    })
    .first();

test.describe('adding an imported menu @smoke', () => {
  test('from a photo to the published menu', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(150_000);
    allowFailedRequests(429, 409);
    const rid = await openImport(page, 'Apply');
    const api = `${API_URL}/v1/restaurants/${rid}`;

    // The same way in right after the restaurant was created, as long as it has no menu.
    await page.goto(`/r/${rid}/settings`);
    const first = page.getByTestId('first-menu');
    await expect(first).toContainText(text('imports.start.title'));
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await shot(page, '1-first-menu');
    await first.getByRole('link', { name: text('imports.link') }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${rid}/menu/import$`));

    await chooser(page).setInputFiles(await photo(page, 'menu.jpg'));
    await startButton(page).click();
    await expect(read(page)).toBeVisible({ timeout: 60_000 });
    // Nothing is accepted, so there is nothing to add.
    await expect(addButton(page)).toBeHidden();
    await read(page)
      .getByRole('button', { name: localeOf() === 'ar' ? /^اقبل ال/ : /^Accept the / })
      .click();
    await expect(addButton(page)).toBeVisible();

    // A category without a name in the restaurant's first language, the one it was created in, is named first, where it stands.
    const current = (await (await page.request.get(`${api}/imports/current`)).json()) as {
      import: { id: string };
    };
    const draftUrl = `${api}/imports/${current.import.id}/draft`;
    const draft = (await (await page.request.get(draftUrl)).json()) as Draft;
    const mezza = draft.categories[0];
    const names = { en: 'Cold mezza', ar: 'مازة باردة' };
    const main = localeOf();
    const other = main === 'ar' ? 'en' : 'ar';
    const unnamed = await page.request.patch(draftUrl, {
      headers: headers(page),
      data: {
        version: draft.version,
        change: { kind: 'category', categoryId: mezza?.id, name: { [other]: names[other] } },
      },
    });
    expect(unnamed.status()).toBe(200);
    await page.reload();
    await expect(addButton(page)).toBeHidden();
    await shot(page, '2-unnamed');
    await read(page)
      .getByRole('button', { name: `${review('add.name')}: ` })
      .click();
    const nameField = page.getByLabel(
      format('menu.category.name', { language: text(`contentLanguage.${main}`) }),
      { exact: true },
    );
    await nameField.fill(names[main]);
    await nameField.press('Enter');

    // Two dishes still wait: the question says that they stay behind.
    await expect(addButton(page)).toBeVisible();
    await addButton(page).click();
    const question = page.getByRole('alertdialog');
    await expect(question).toContainText(formatCount('imports.review.add.pending', 2));
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await shot(page, '3-question');
    await question.getByRole('button', { name: review('add.cancel') }).click();
    await expect(question).toBeHidden();

    // Somebody adds one of the dishes by hand meanwhile: nothing is added, and the draft shows it.
    const own = await page.request.post(`${api}/categories`, {
      headers: headers(page),
      data: { name: { en: 'Drinks', ar: 'مشروبات' } },
    });
    const { id: categoryId } = (await own.json()) as { id: string };
    const byHand = await page.request.post(`${api}/items`, {
      headers: headers(page),
      data: { categoryId, name: { en: 'Ayran', ar: 'عيران' }, basePriceMinor: 250 },
    });
    expect(byHand.status()).toBe(201);
    await addButton(page).click();
    await question.getByRole('button', { name: review('add.confirm'), exact: true }).click();
    await expect(page.getByText(review('add.changed')).first()).toBeVisible();
    await expect(read(page).locator('li[data-dish="Ayran"]')).toHaveAttribute(
      'data-dish-state',
      'left_out',
    );

    // Hummus, Moutabal, Fattoush, Tabbouleh and Lemonade go on the menu, hidden.
    await addButton(page).click();
    await question.getByRole('button', { name: review('add.confirm'), exact: true }).click();
    await expect(applied(page)).toBeVisible();
    await expect(applied(page).getByRole('heading')).toBeFocused();
    await expect(applied(page).getByRole('heading')).toHaveText(
      formatCount('imports.applied.title', 5),
    );
    await expect(applied(page)).toContainText(formatCount('imports.applied.hidden', 5));
    await expect(applied(page)).toContainText(formatCount('imports.applied.allergens', 5));
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await shot(page, '4-applied');
    const menu = async () => {
      const answer = (await (await page.request.get(`${api}/menu`)).json()) as {
        items: { name: { en: string }; isVisible: boolean }[];
        categories: { name: { en: string } }[];
        restaurantId: string;
      };
      return {
        categories: answer.categories.map(({ name }) => name.en),
        items: answer.items.map(({ name, isVisible }) => [name.en, isVisible]),
      };
    };
    expect(await menu()).toEqual({
      categories: ['Drinks', 'Cold mezza'],
      items: [
        ['Ayran', true],
        ['Lemonade', false],
        ['Hummus', false],
        ['Moutabal', false],
        ['Fattoush', false],
        ['Tabbouleh', false],
      ],
    });

    // It is still there after leaving the page, and shows them in one step.
    await page.reload();
    await applied(page)
      .getByRole('button', { name: text('imports.applied.show') })
      .click();
    await expect(applied(page)).toContainText(text('imports.applied.visible'));
    await expect(applied(page).getByRole('heading')).toBeFocused();
    await expectAccessible();

    // Publishing is the usual step, and diners read the allergens as not confirmed.
    await applied(page)
      .getByRole('link', { name: text('imports.applied.toMenu') })
      .click();
    await page
      .getByTestId('publish-bar')
      .getByRole('button', { name: text('publish.publish'), exact: true })
      .click();
    await expect(page.getByTestId('unconfirmed-warning')).toBeVisible();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: text('publish.dialog.confirm'), exact: true })
      .click();
    await expect(
      page.getByText(format('publish.dialog.published', { version: 1 }), { exact: true }),
    ).toBeVisible();
    const { slug } = (await (await page.request.get(api)).json()) as { slug: string };
    for (const [locale, dishes] of [
      ['en', ['Hummus', 'Lemonade', 'Ayran']],
      ['ar', ['حمّص', 'ليموناضة', 'عيران']],
    ] as const) {
      const diner = await browser.newContext({ viewport: { width: 360, height: 780 } });
      await diner.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: DINER_URL }]);
      const phone = await diner.newPage();
      await phone.goto(`${DINER_URL}/r/${slug}`);
      await expect(phone.getByTestId('menu-dish')).toHaveCount(6);
      for (const name of dishes) {
        await expect(phone.getByTestId('menu-dish').filter({ hasText: name })).toHaveCount(1);
      }
      await expect(phone.getByText('Labneh')).toHaveCount(0);
      await phone
        .getByTestId('menu-dish')
        .filter({ hasText: dishes[0] })
        .getByRole('link')
        .first()
        .click();
      await expect(phone.getByTestId('dish-details')).toContainText(dinerText(locale, 'never'));
      await diner.close();
    }

    // The next menu can be imported at once.
    await page.goto(`/r/${rid}/menu/import`);
    await expect(applied(page)).toContainText(text('imports.applied.visible'));
    await expect(chooser(page)).toBeAttached();
    await page.goto(`/r/${rid}/settings`);
    await expect(page.getByTestId('first-menu')).toHaveCount(0);
  });
});
