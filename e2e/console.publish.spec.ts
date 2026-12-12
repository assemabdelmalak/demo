import { readFileSync } from 'node:fs';

import { type Page } from '@playwright/test';

import {
  expectNoHorizontalScroll,
  field,
  format,
  localeOf,
  signUpOwner,
  text,
} from './console-helpers';
import { expect, test } from './fixtures';

/**
 * Publishing and previewing (P2-T08.b, ADR-041) on a 360 px phone, in English (phone-console)
 * and Arabic (phone-console-ar). A new restaurant starts unpublished; the owner publishes its
 * first dish (with the unconfirmed-allergens warning), sees "Nothing to publish", changes a
 * price and publishes again with that change listed. Then a preview link: the diner's page
 * shows the draft under its banner, with no referrer and no indexing, until the owner cancels
 * the link in "Versions and links".
 */

type Messages = { [key: string]: string | Messages };

/** A diner catalogue string by dotted key (the console helpers read the console's catalogues). */
function dinerText(key: string): string {
  const catalogue = JSON.parse(
    readFileSync(new URL(`../apps/diner/messages/${localeOf()}.json`, import.meta.url), 'utf8'),
  ) as Messages;
  let node: string | Messages | undefined = catalogue;
  for (const part of key.split('.')) node = typeof node === 'object' ? node[part] : undefined;
  if (typeof node !== 'string') throw new Error(`no diner message ${key}`);
  return node;
}

const pick = (names: { en: string; ar: string }) => names[localeOf()];
const languageLabel = (key: string) =>
  format(key, { language: text(`contentLanguage.${localeOf()}`) });

function answered(page: Page, method: string, path: RegExp) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method && path.test(new URL(response.url()).pathname),
  );
}

const bar = (page: Page) => page.getByTestId('publish-bar');

async function publishNow(page: Page) {
  const dialog = page.getByRole('dialog');
  const done = answered(page, 'POST', /\/menu\/publish$/);
  await dialog.getByRole('button', { name: text('publish.dialog.confirm'), exact: true }).click();
  expect((await done).ok()).toBe(true);
  await expect(dialog).toBeHidden();
}

test.describe('publish and preview @smoke', () => {
  test('publish a first version, publish a price change, then preview and cancel the link', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(240_000);
    allowFailedRequests(429);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(page, `E2E Publish ${stamp}`);
    await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`Publish ${stamp}`);
    await page.getByLabel(text('createRestaurant.slug'), { exact: true }).fill(`e2e-pub-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    const menuUrl = page.url().replace(/\/settings$/, '/menu');
    await page.goto(menuUrl);

    // A new restaurant has never been published, and an empty menu cannot be.
    await expect(bar(page)).toContainText(text('publish.state.never'));
    await bar(page)
      .getByRole('button', { name: text('publish.publish'), exact: true })
      .click();
    let dialog = page.getByRole('dialog');
    await expect(
      dialog.getByRole('heading', { name: text('publish.dialog.titleFirst') }),
    ).toBeVisible();
    await expect(dialog).toContainText(text('publish.dialog.empty'));
    await expect(
      dialog.getByRole('button', { name: text('publish.dialog.confirm'), exact: true }),
    ).toBeDisabled();
    await dialog.getByRole('button', { name: text('publish.dialog.cancel'), exact: true }).click();
    await expect(dialog).toBeHidden();

    // A category and a dish whose allergens are not confirmed.
    const category = pick({ en: 'Mezze', ar: 'مازة' });
    await page.getByRole('button', { name: text('menu.categories.add'), exact: true }).click();
    let sheet = page.getByRole('dialog');
    await sheet.getByLabel(languageLabel('menu.category.name'), { exact: true }).fill(category);
    await sheet.getByRole('button', { name: text('menu.category.create'), exact: true }).click();
    await expect(sheet).toBeHidden();
    const dish = pick({ en: 'Hummus', ar: 'حمص' });
    await page.getByRole('button', { name: format('menu.dishes.addTo', { category }) }).click();
    sheet = page.getByRole('dialog');
    await field(page, languageLabel('menu.dish.name')).fill(dish);
    await sheet.getByRole('tab', { name: text('menu.dish.tabs.prices'), exact: true }).click();
    await field(page, format('menu.dish.price', { currency: 'USD' })).fill('5');
    let done = answered(page, 'POST', /\/items$/);
    await sheet.getByRole('button', { name: text('menu.dish.create'), exact: true }).click();
    expect((await done).status()).toBe(201);
    await expect(sheet).toBeHidden();

    // The first publish warns about the unconfirmed allergens and still goes ahead.
    await bar(page)
      .getByRole('button', { name: text('publish.publish'), exact: true })
      .click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('unconfirmed-warning')).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await publishNow(page);
    await expect(
      page.getByText(format('publish.dialog.published', { version: 1 }), { exact: true }),
    ).toBeVisible();
    await expect(bar(page)).toContainText(format('publish.state.upToDate', { version: 1 }));
    const nothing = bar(page).getByRole('button', {
      name: text('publish.nothingToPublish'),
      exact: true,
    });
    await expect(nothing).toHaveAttribute('aria-disabled', 'true');
    // Playwright counts aria-disabled as disabled; a forced click shows that it opens nothing.
    await nothing.click({ force: true });
    await expect(page.getByRole('dialog')).toBeHidden();

    // A new price is a change diners don't see yet, listed in the dialog.
    const row = page.locator('section#dishes li').filter({ hasText: dish });
    await row
      .getByRole('button', { name: new RegExp(dish) })
      .filter({ hasText: '$5.00' })
      .click();
    const quickPrice = row.getByLabel(format('menu.dishes.quickPrice', { currency: 'USD' }));
    await quickPrice.fill('6');
    done = answered(page, 'PATCH', /\/items\/[0-9a-f-]{36}$/);
    await quickPrice.press('Enter');
    expect((await done).status()).toBe(200);
    await expect(bar(page)).toContainText(format('publish.state.changes', { version: 1 }));
    await bar(page)
      .getByRole('button', { name: text('publish.publish'), exact: true })
      .click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: text('publish.dialog.title') })).toBeVisible();
    await expect(dialog).toContainText(
      format('publish.dialog.priceChange', { name: dish, from: '$5.00', to: '$6.00' }),
    );
    await publishNow(page);
    await expect(bar(page)).toContainText(format('publish.state.upToDate', { version: 2 }));

    // A preview link, opened as a diner would.
    await bar(page)
      .getByRole('button', { name: text('publish.preview'), exact: true })
      .click();
    dialog = page.getByRole('dialog');
    const open = dialog.getByRole('link', { name: text('publish.previewDialog.open') });
    await expect(open).toHaveAttribute('href', /\/preview\/[A-Za-z0-9_-]{43}$/);
    await expect(open).toHaveAttribute('rel', /noreferrer/);
    await expectAccessible();
    const previewUrl = (await open.getAttribute('href')) ?? '';
    await dialog
      .getByRole('button', { name: text('publish.previewDialog.close'), exact: true })
      .click();

    const response = await page.goto(previewUrl);
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.getByTestId('preview-banner')).toContainText(dinerText('preview.banner'));
    await expect(page.getByRole('heading', { name: dish })).toBeVisible();
    await expect(page.getByTestId('preview-dish')).toContainText('$6.00');
    // The pounds under it at the rate the link was made with: a new restaurant's 89,500,
    // rounded to 5,000 (6.00 × 89,500 = 537,000 → 535,000; ADR-051).
    await expect(page.getByTestId('preview-dish')).toContainText(
      localeOf() === 'ar' ? '535,000 ل.ل.' : '535,000 LBP',
    );
    await expect(page.getByTestId('rate-disclosure')).toHaveText(
      dinerText('menu.rate.usd').replace('{rate}', '89,500'),
    );
    await expect(page.getByTestId('dish-allergens')).toContainText(dinerText('allergens.never'));
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // Versions and links: both versions, the live one marked, and the open link cancelled.
    await page.goto(menuUrl);
    await bar(page)
      .getByRole('button', { name: text('publish.history'), exact: true })
      .click();
    sheet = page.getByRole('dialog');
    await expect(sheet).toContainText(format('publish.sheet.version', { version: 2 }));
    await expect(sheet).toContainText(format('publish.sheet.version', { version: 1 }));
    await expect(sheet.getByText(text('publish.sheet.live'), { exact: true })).toHaveCount(1);
    await expectAccessible();
    const cancelPrefix = text('publish.sheet.cancelLinkLabel').split('{')[0] ?? '';
    done = answered(page, 'DELETE', /\/menu\/previews\/[0-9a-f-]{36}$/);
    await sheet.getByRole('button', { name: new RegExp(`^${cancelPrefix}`) }).click();
    expect((await done).status()).toBe(204);
    await expect(sheet).toContainText(text('publish.sheet.linksEmpty'));

    // A cancelled link no longer opens.
    await page.goto(previewUrl);
    await expect(
      page.getByRole('heading', { name: dinerText('preview.ended.title') }),
    ).toBeVisible();
  });
});
