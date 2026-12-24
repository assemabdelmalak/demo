import { type Locator, type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The text size control (UX §9, P3-T08.b, ADR-058) on the seeded Beit Tayta menu, in English and
 * Arabic at phone width: "Aa" in the menu header opens A / A+ / A++; a bigger size grows every
 * text at once, is kept on the phone for the next page and the next visit, and leaves the menu
 * free of serious accessibility issues; Escape closes the choices and gives focus back. With no
 * JavaScript the control is hidden (it could not keep a choice) and the menu shows at its normal
 * size. Only reads the published menu.
 */

const SLUG = 'beit-tayta';
const FATTOUSH = { en: 'Fattoush', ar: 'فتّوش' } as const;

/** The rendered font size of an element, in CSS pixels. */
async function fontSize(locator: Locator): Promise<number> {
  return locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
}

function control(page: Page): Locator {
  return page.getByRole('button', { name: dinerText('textSize.label'), exact: true });
}

function option(page: Page, size: 'base' | 'large' | 'largest'): Locator {
  return page
    .getByTestId('text-size-options')
    .getByRole('button', { name: dinerText(`textSize.name.${size}`), exact: true });
}

test.describe('diner text size @smoke', () => {
  test('A++ grows the menu, is kept for the dish page and the next visit, and stays accessible', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${SLUG}`);
    const title = page.getByRole('heading', { level: 1 });
    const dish = page.getByRole('link', { name: FATTOUSH[localeOf()], exact: true });
    await expect(title).toBeVisible();
    const normalTitle = await fontSize(title);
    const normalBody = await fontSize(page.locator('body'));
    expect(normalBody).toBe(16);

    // The page's own letters: "Aa" and A / A+ / A++ in English, "أ" and أ / أ+ / أ++ in Arabic.
    await expect(control(page)).toHaveText(
      `${dinerText('textSize.button')}${dinerText('textSize.label')}`,
    );
    await control(page).click();
    await expect(control(page)).toHaveAttribute('aria-expanded', 'true');
    for (const size of ['base', 'large', 'largest'] as const) {
      await expect(option(page, size)).toHaveText(
        `${dinerText(`textSize.short.${size}`)}${dinerText(`textSize.name.${size}`)}`,
      );
    }
    const options = page.getByRole('group', { name: dinerText('textSize.label') });
    await expect(options.getByRole('button')).toHaveCount(3);
    await expect(option(page, 'base')).toHaveAttribute('aria-pressed', 'true');
    for (const button of await options.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }

    await option(page, 'largest').click();
    await expect(option(page, 'largest')).toHaveAttribute('aria-pressed', 'true');
    await expect(option(page, 'base')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('html')).toHaveAttribute('data-text-size', 'largest');
    expect(await fontSize(page.locator('body'))).toBeCloseTo(normalBody * 1.3, 1);
    expect(await fontSize(title)).toBeCloseTo(normalTitle * 1.3, 1);
    // The choices stay open to compare; the page with them open is checked too.
    await expectAccessible();

    // Escape closes the choices and gives focus back to the button.
    await option(page, 'largest').focus();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('text-size-options')).toBeHidden();
    await expect(control(page)).toBeFocused();
    await expect(control(page)).toHaveAttribute('aria-expanded', 'false');
    await expectAccessible();

    // Kept on the phone: the dish's own page, and the menu after a reload, open at A++.
    const dishPage = await page.context().newPage();
    await dishPage.goto((await dish.getAttribute('href')) ?? '');
    await expect(dishPage.getByRole('heading', { level: 1 })).toHaveText(FATTOUSH[localeOf()]);
    await expect(dishPage.locator('html')).toHaveAttribute('data-text-size', 'largest');
    expect(await fontSize(dishPage.locator('body'))).toBeCloseTo(normalBody * 1.3, 1);
    await dishPage.close();

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-text-size', 'largest');
    expect(await fontSize(page.locator('body'))).toBeCloseTo(normalBody * 1.3, 1);
    // The dish sheet at A++ too.
    await dish.click();
    const sheet = page.getByRole('dialog', { name: FATTOUSH[localeOf()] });
    await expect(sheet).toBeVisible();
    expect(await fontSize(sheet)).toBeCloseTo(normalBody * 1.3, 1);
    await expectAccessible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    // A tap elsewhere closes the choices; A brings the normal size back.
    await control(page).click();
    await expect(option(page, 'largest')).toHaveAttribute('aria-pressed', 'true');
    await option(page, 'base').click();
    expect(await fontSize(page.locator('body'))).toBe(normalBody);
    // A category's heading: the open choices sit over the restaurant's name on a narrow phone.
    await page.getByRole('heading', { level: 2 }).first().click();
    await expect(page.getByTestId('text-size-options')).toBeHidden();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-text-size', 'base');
  });

  test('with JavaScript switched off, the control is hidden and the menu is at its normal size', async ({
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
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(control(page)).toBeHidden();
    expect(await fontSize(page.locator('body'))).toBe(16);
    await context.close();
  });
});
