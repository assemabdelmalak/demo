import { type Locator, type Page } from '@playwright/test';

import { expectNoHorizontalScroll, format, localeOf, signUpOwner, text } from './console-helpers';
import { expect, test } from './fixtures';

/**
 * Menu categories and kitchen stations (P2-T03): a new owner adds a station and three
 * categories on a 360 px phone, then reorders them by dragging with a mouse, with the keyboard
 * and with a row's menu, and the order survives a reload. Runs in English (phone-console) and
 * Arabic (phone-console-ar), where the list and the drag handles sit right to left.
 */

const NAMES = {
  mezze: { en: 'Mezze', ar: 'مازة' },
  grills: { en: 'Grills', ar: 'مشاوي' },
  desserts: { en: 'Desserts', ar: 'حلويات' },
} as const;
type Key = keyof typeof NAMES;

const nameIn = (key: Key) => NAMES[key][localeOf()];
const label = (key: string, language: 'en' | 'ar') =>
  format(key, { language: text(`contentLanguage.${language}`) });

function rows(page: Page): Locator {
  return page.locator('section#categories ol > li');
}

/** The category names in the order the list shows them. */
async function order(page: Page): Promise<string[]> {
  return rows(page).locator(':scope > button:nth-of-type(2) > span:first-child').allTextContents();
}

function row(page: Page, key: Key): Locator {
  return rows(page).filter({ hasText: nameIn(key) });
}

function handle(page: Page, key: Key): Locator {
  return page.getByRole('button', { name: format('menu.categories.drag', { name: nameIn(key) }) });
}

/** Waits for the next saved order, so the list is settled before it is read. */
function orderSaved(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname.endsWith('/categories/order'),
  );
}

async function addCategory(page: Page, key: Key, extra?: (sheet: Locator) => Promise<void>) {
  await page.getByRole('button', { name: text('menu.categories.add'), exact: true }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: text('menu.category.newTitle') })).toBeVisible();
  await sheet.getByLabel(label('menu.category.name', 'en'), { exact: true }).fill(NAMES[key].en);
  await sheet.getByLabel(label('menu.category.name', 'ar'), { exact: true }).fill(NAMES[key].ar);
  await extra?.(sheet);
  await sheet.getByRole('button', { name: text('menu.category.create'), exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(row(page, key)).toBeVisible();
}

test.describe('menu categories @smoke', () => {
  test('add categories and a station, reorder by drag, keyboard and menu, then delete', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(page, `E2E Menu ${stamp}`);
    await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`Menu ${stamp}`);
    await page.getByLabel(text('createRestaurant.slug'), { exact: true }).fill(`e2e-menu-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    await page.goto(page.url().replace(/\/settings$/, '/menu'));

    await expect(page.getByRole('heading', { level: 1, name: text('nav.menu') })).toBeVisible();
    await expect(page.getByText(text('menu.categories.empty'))).toBeVisible();
    await expect(page.getByText(text('menu.stations.empty'))).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // A kitchen station first, so a category can send its dishes there.
    await page.getByRole('button', { name: text('menu.stations.add'), exact: true }).click();
    const stationDialog = page.getByRole('dialog');
    await stationDialog
      .getByLabel(label('menu.stations.name', 'en'), { exact: true })
      .fill('Charcoal grill');
    await stationDialog
      .getByLabel(label('menu.stations.name', 'ar'), { exact: true })
      .fill('الفحم');
    await stationDialog
      .getByRole('button', { name: text('menu.stations.create'), exact: true })
      .click();
    await expect(stationDialog).toBeHidden();
    const station = locale === 'ar' ? 'الفحم' : 'Charcoal grill';
    await expect(page.locator('section#stations li').filter({ hasText: station })).toBeVisible();

    // Three categories; Grills goes to the station and is offered only at set times.
    await addCategory(page, 'mezze');
    await addCategory(page, 'grills', async (sheet) => {
      await sheet.getByRole('radio', { name: text('menu.category.limited') }).click();
      const window = sheet.getByRole('group', {
        name: format('menu.schedule.window', { number: 1 }),
      });
      await expect(window).toBeVisible();
      await window.getByLabel(text('menu.schedule.to'), { exact: true }).fill('23:00');
      await sheet.getByRole('combobox', { name: text('menu.category.station') }).click();
      await page.getByRole('option', { name: station }).click();
      await expectAccessible();
    });
    await addCategory(page, 'desserts');
    expect(await order(page)).toEqual([nameIn('mezze'), nameIn('grills'), nameIn('desserts')]);
    await expect(row(page, 'grills')).toContainText(
      format('menu.categories.station', { name: station }),
    );
    await expect(row(page, 'grills')).toContainText('12:00–23:00');
    await expectNoHorizontalScroll(page);

    // Drag Desserts above Mezze by its handle, with the mouse.
    const from = await handle(page, 'desserts').boundingBox();
    const to = await handle(page, 'mezze').boundingBox();
    if (!from || !to) throw new Error('handles not on screen');
    let saved = orderSaved(page);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 10, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 4, { steps: 12 });
    await page.mouse.up();
    expect((await saved).status()).toBe(200);
    expect(await order(page)).toEqual([nameIn('desserts'), nameIn('mezze'), nameIn('grills')]);

    // Mezze one place down with the keyboard: lift, move, drop, announced in the page's language.
    // Each key waits for the list to answer the last, as it listens a moment after the lift.
    const announced = page.locator('[id^="DndLiveRegion"]');
    const announcement = (key: string, position: number) =>
      format(`menu.categories.announce.${key}`, { name: nameIn('mezze'), position, total: 3 });
    saved = orderSaved(page);
    await handle(page, 'mezze').focus();
    await page.keyboard.press('Space');
    await expect(handle(page, 'mezze')).toHaveAttribute('aria-pressed', 'true');
    // A row low on the screen scrolls the page on the first press and moves on the next.
    await expect(async () => {
      await page.keyboard.press('ArrowDown');
      await expect(announced).toHaveText(announcement('over', 3), { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    await page.keyboard.press('Space');
    expect((await saved).status()).toBe(200);
    await expect(announced).toHaveText(announcement('end', 3));
    expect(await order(page)).toEqual([nameIn('desserts'), nameIn('grills'), nameIn('mezze')]);

    // And back up from its menu, for anyone who cannot drag.
    saved = orderSaved(page);
    await page
      .getByRole('button', { name: format('menu.categories.actions', { name: nameIn('mezze') }) })
      .click();
    await page.getByRole('menuitem', { name: text('menu.categories.moveUp') }).click();
    expect((await saved).status()).toBe(200);
    expect(await order(page)).toEqual([nameIn('desserts'), nameIn('mezze'), nameIn('grills')]);

    // The order is the API's, not just the page's.
    await page.reload();
    await expect(rows(page)).toHaveCount(3);
    expect(await order(page)).toEqual([nameIn('desserts'), nameIn('mezze'), nameIn('grills')]);

    // Desserts has no dishes, so it goes after a confirmation.
    await page
      .getByRole('button', {
        name: format('menu.categories.actions', { name: nameIn('desserts') }),
      })
      .click();
    await page.getByRole('menuitem', { name: text('menu.categories.delete') }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText(text('menu.deleteCategory.empty'));
    await expectAccessible();
    await confirm
      .getByRole('button', { name: text('menu.deleteCategory.delete'), exact: true })
      .click();
    await expect(confirm).toBeHidden();
    await expect(rows(page)).toHaveCount(2);
    await page.reload();
    expect(await order(page)).toEqual([nameIn('mezze'), nameIn('grills')]);
  });
});
