import { randomUUID } from 'node:crypto';

import { type Locator, type Page } from '@playwright/test';

import { API_URL, expectNoHorizontalScroll, format, localeOf, text } from './console-helpers';
import { expect, test } from './fixtures';
import { chooser, csv, openImport, pageName, photo, read, startButton } from './import-helpers';

/**
 * Checking an import's draft beside its photos (P6-T03.b, ADR-078), at 360 px in English and Arabic and on
 * a tablet. The worker's stand-in reads every photo as the same small menu of 8 dishes: two readers
 * disagree about Labneh, and Vine leaves has a diet label. Needs what `console.import.spec.ts` needs.
 */

/** What makes the stand-in read a CSV file another way (packages/ai/src/import/stand-in.ts). */
const HANDWRITTEN = 'stand-in: handwritten';
const POUNDS = 'stand-in: pounds';

interface DraftDish {
  id: string;
  name: { en?: string };
  prices: { minor: number | null }[];
  decision: string;
}
interface Draft {
  importId: string;
  version: number;
  summary: { dishes: number; accepted: number; leftOut: number; pending: number };
  categories: { dishes: DraftDish[] }[];
}

/** Temporary: printed into the job's log, to be looked at (scripts/visual-references.mjs). */
async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  await page.waitForTimeout(400);
  await page.screenshot({
    fullPage,
    path: `test-results/new-references/e2e/${test.info().project.name}-${name}.png`,
  });
}

const review = (key: string) => text(`imports.review.${key}`);

async function draftOf(page: Page, rid: string): Promise<Draft> {
  const base = `${API_URL}/v1/restaurants/${rid}/imports`;
  const current = (await (await page.request.get(`${base}/current`)).json()) as {
    import: { id: string };
  };
  const answer = await page.request.get(`${base}/${current.import.id}/draft`);
  expect(answer.status()).toBe(200);
  return (await answer.json()) as Draft;
}
const dishOf = (draft: Draft, name: string) =>
  draft.categories.flatMap(({ dishes }) => dishes).find((dish) => dish.name.en === name);

/** A dish in the list, by its English name. */
const dish = (page: Page, name: string) => read(page).locator(`li[data-dish="${name}"]`);
/** A dish's button: "Accept: Labneh". */
const act = (card: Locator, key: string) =>
  card.getByRole('button', { name: `${review(key)}: `, exact: false });
/** "Accept the 6 clear dishes on this page", whatever the number. */
const acceptPage = (page: Page) =>
  read(page).getByRole('button', { name: localeOf() === 'ar' ? /^اقبل ال/ : /^Accept the / });
const inState = (page: Page, state: string) => read(page).locator(`li[data-dish-state="${state}"]`);
const lookOnly = (page: Page) =>
  read(page).getByRole('button', { name: review('filter.look').split('(')[0]?.trim() });
const priceField = (within: Locator) =>
  within.getByLabel(format('menu.dish.price', { currency: 'USD' }), { exact: true });

test.describe('checking an imported menu @smoke', () => {
  test('beside its photo: clear dishes together, flagged ones one by one', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const rid = await openImport(page, 'Check');
    await chooser(page).setInputFiles([
      await photo(page, 'mezza.jpg'),
      csv('grills.csv', [`${POUNDS},1`]),
    ]);
    await startButton(page).click();
    await expect(read(page)).toBeVisible({ timeout: 60_000 });

    // The photo is really there, and is drawn larger and smaller inside its frame.
    const picture = read(page).getByRole('img', {
      name: format('imports.review.photo.alt', { page: pageName(1) }),
    });
    await expect
      .poll(() => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBe(1200);
    const width = async () => (await picture.boundingBox())?.width ?? 0;
    const fitted = await width();
    await read(page)
      .getByRole('button', { name: review('photo.in') })
      .click();
    await expect.poll(async () => Math.round(((await width()) / fitted) * 10)).toBe(15);
    await expectNoHorizontalScroll(page);
    await read(page)
      .getByRole('button', { name: review('photo.out') })
      .click();
    await expect.poll(async () => Math.round(((await width()) / fitted) * 10)).toBe(10);

    // Its 8 dishes, two of them with a reason to look in words.
    await expect(read(page).locator('li[data-dish]')).toHaveCount(8);
    await expect(inState(page, 'clear')).toHaveCount(6);
    await expect(dish(page, 'Labneh')).toContainText(text('imports.flags.dish.readers_disagree'));
    await expect(dish(page, 'Labneh')).toContainText('$4.00');
    await expect(dish(page, 'Vine leaves')).toContainText(text('imports.flags.dish.diet_label'));
    await expect(dish(page, 'Hummus')).toContainText(review('machine'));
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    await shot(page, '1-review');
    await dish(page, 'Labneh').scrollIntoViewIfNeeded();
    await shot(page, '2-scrolled', false);

    // The page's button takes the clear ones and leaves the flagged ones.
    await acceptPage(page).click();
    await expect(inState(page, 'accepted')).toHaveCount(6);
    await expect(inState(page, 'look')).toHaveCount(2);
    await expect(acceptPage(page)).toBeHidden();
    await expect(read(page).getByRole('heading', { name: pageName(1), exact: true })).toBeFocused();

    // Only what needs a look: the price is typed again from the photo, and Enter alone accepts nothing.
    await lookOnly(page).click();
    await expect(read(page).locator('li[data-dish]')).toHaveCount(2);
    await act(dish(page, 'Labneh'), 'edit').click();
    const form = page.getByTestId('draft-dish-form');
    await expect(form.getByRole('heading')).toBeFocused();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await shot(page, '3-form');
    await priceField(form).fill('four');
    await priceField(form).press('Enter');
    await expect(form.getByText(text('validation.price.invalid'))).toBeVisible();
    await expect(priceField(form)).toBeFocused();
    await priceField(form).fill(localeOf() === 'ar' ? '٤٫٢٥' : '4.25');
    await priceField(form).press('Enter');
    await expect(form).toBeHidden();
    // Typed again, its price raises no question any more: it is a clear dish now, and still waits.
    let draft = await draftOf(page, rid);
    expect(dishOf(draft, 'Labneh')).toMatchObject({
      decision: 'pending',
      prices: [{ minor: 425 }],
    });
    await expect(read(page).locator('li[data-dish]')).toHaveCount(1);
    await act(dish(page, 'Vine leaves'), 'acceptChecked').click();
    await expect(read(page).getByText(review('filter.none'))).toBeVisible();

    // The other page: prices without a currency, in thousands, converted at the restaurant's rate.
    const grills = read(page).getByRole('button', {
      name: format('imports.review.nextPage', { page: pageName(2) }),
    });
    await grills.click();
    await expect(read(page).getByRole('heading', { name: pageName(2), exact: true })).toBeFocused();
    await expect(read(page).getByText(review('photo.table'))).toBeVisible();
    await expect(inState(page, 'look')).toHaveCount(2);
    await read(page)
      .getByRole('button', { name: review('filter.all').split('(')[0]?.trim() })
      .click();
    const kafta = dish(page, 'Kafta');
    await expect(kafta).toContainText('1,790');
    await expect(act(kafta, 'accept')).toBeHidden();
    await shot(page, '4-questions');
    for (const answer of [
      text('currency.LBP'),
      review('questions.thousands.yes'),
      review('questions.convert.yes'),
    ]) {
      const chip = read(page).getByRole('button', { name: answer, exact: true });
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(kafta).toContainText('$20.00');
    await expect(kafta).toContainText('1,790');
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // One left out and taken in again, the other accepted.
    await act(kafta, 'leaveOut').click();
    await expect(kafta).toHaveAttribute('data-dish-state', 'left_out');
    await expect(kafta.getByRole('heading')).toBeFocused();
    await act(kafta, 'takeIn').click();
    await expect(kafta).toHaveAttribute('data-dish-state', 'clear');
    await act(kafta, 'accept').click();
    await expect(kafta).toHaveAttribute('data-dish-state', 'accepted');
    await act(dish(page, 'Shish taouk'), 'leaveOut').click();
    await read(page)
      .getByRole('button', {
        name: format('imports.review.nextPage', { page: pageName(1) }),
      })
      .click();
    await act(dish(page, 'Labneh'), 'accept').click();
    await expect(read(page).getByText(review('allDone'))).toBeVisible();

    // Every tap was saved, and nothing is on the menu.
    draft = await draftOf(page, rid);
    expect(draft.summary).toMatchObject({ dishes: 10, accepted: 9, leftOut: 1, pending: 0 });
    expect(dishOf(draft, 'Kafta')?.prices).toMatchObject([{ minor: 2000 }]);
    await page.reload();
    await expect(read(page).getByText(review('allDone'))).toBeVisible();
    await expect(inState(page, 'accepted')).toHaveCount(8);
    await page.goto(`/r/${rid}/menu`);
    await expect(page.getByText(text('menu.categories.empty'))).toBeVisible();
  });

  test('a handwritten page, a missed dish, two people, and reading it again', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429, 409);
    const rid = await openImport(page, 'Hand');
    await chooser(page).setInputFiles(csv('board.csv', [`${HANDWRITTEN},1`]));
    await startButton(page).click();
    await expect(read(page)).toBeVisible({ timeout: 60_000 });

    // Every dish is looked at alone: the page has no button for all of them.
    await expect(read(page).getByText(text('imports.flags.page.handwritten'))).toBeVisible();
    await expect(inState(page, 'look')).toHaveCount(8);
    await expect(acceptPage(page)).toBeHidden();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // With the keyboard alone: accept, and go on from the same dish.
    const hummus = dish(page, 'Hummus');
    await act(hummus, 'acceptChecked').focus();
    await page.keyboard.press('Enter');
    await expect(hummus).toHaveAttribute('data-dish-state', 'accepted');
    await expect(hummus.getByRole('heading')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(act(hummus, 'edit')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(act(hummus, 'undo')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(hummus).toHaveAttribute('data-dish-state', 'look');

    // A dish the reading missed.
    await read(page)
      .getByRole('button', { name: review('missing.action') })
      .click();
    const form = page.getByTestId('draft-dish-form');
    await form.getByRole('button', { name: review('missing.save') }).click();
    await expect(form.getByText(text('validation.dishName.custom'))).toBeVisible();
    await expectAccessible();
    await form
      .getByLabel(format('menu.dish.name', { language: text('contentLanguage.en') }), {
        exact: true,
      })
      .fill('Kibbeh');
    await priceField(form).fill('7.50');

    await shot(page, '5-missing');

    // Leaving it for another dish asks first.
    await act(dish(page, 'Ayran'), 'edit').click();
    await expect(page.getByText(text('unsaved.title'))).toBeVisible();
    await page.getByRole('button', { name: text('unsaved.keep') }).click();
    await form.getByRole('button', { name: review('missing.save') }).click();
    await expect(dish(page, 'Kibbeh')).toContainText('$7.50');

    // Somebody else changes the draft meanwhile: nothing is overwritten, and the page shows their change.
    const draft = await draftOf(page, rid);
    const other = await page.request.patch(
      `${API_URL}/v1/restaurants/${rid}/imports/${draft.importId}/draft`,
      {
        headers: { origin: new URL(page.url()).origin, 'idempotency-key': randomUUID() },
        data: {
          version: draft.version,
          change: {
            kind: 'dish',
            dishId: dishOf(draft, 'Ayran')?.id,
            set: { prices: [{ label: null, minor: 250 }] },
          },
        },
      },
    );
    expect(other.status()).toBe(200);
    await act(dish(page, 'Ayran'), 'acceptChecked').click();
    await expect(page.getByText(review('outOfDate')).first()).toBeVisible();
    await expect(dish(page, 'Ayran')).toContainText('$2.50');
    await expect(dish(page, 'Ayran')).toHaveAttribute('data-dish-state', 'look');

    // Read again: said first what it replaces; the page comes back with its dishes as they are printed.
    await read(page)
      .getByRole('button', { name: review('again.action') })
      .click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expectAccessible();
    await page.getByRole('button', { name: review('again.confirm'), exact: true }).click();
    await expect(page.getByTestId('import-progress')).toBeVisible();
    await expect(read(page)).toBeVisible({ timeout: 60_000 });
    await expect(dish(page, 'Ayran')).toContainText('$2.00');
    await expect(inState(page, 'accepted')).toHaveCount(0);
  });
});
