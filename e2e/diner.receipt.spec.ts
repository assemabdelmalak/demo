import { randomUUID } from 'node:crypto';

import { type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

import { API_URL, expectNoHorizontalScroll, localeOf, signUpOwner } from './console-helpers';
import { dinerText, openTableSheet, watchMenuEvents } from './diner-helpers';
import { expect, test } from './fixtures';
import { joinTable, phone, sessionOf } from './phone-helpers';

/**
 * A person's receipt (P5-T04.b, ADR-073, UX §6.6), in English and Arabic at phone width. One owner
 * per project has hummus at $6.01 and falafel at $4.50, 10 % service and 11 % VAT inside the prices.
 *
 * - Rami has the hummus and Nour the falafel; Nour pays for both. Before that Rami's bill has no
 *   **View receipt**; after it, it opens beside the table.
 * - Somebody Rami sent the link to opens it with no cookie of the table: Rami's hummus, the sums,
 *   their VAT as on the bill, the total and "Covered by Nour", none of Nour's dishes, marked as still
 *   open.
 * - **Share on WhatsApp** carries the summary and the link. Its address is read, never opened, so
 *   nothing is ever sent.
 * - Staff close the table: the thank-you screen has the receipt too, and it is final.
 * - A phone that never chose a language opens the link in the restaurant's own, English or Arabic,
 *   and keeps the other one once it is chosen; a phone that chose before keeps its choice.
 * - A link changed by one character opens nothing.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Receipt Kitchen', ar: 'مطبخ الإيصال' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
const FALAFEL = { en: 'Falafel', ar: 'فلافل' } as const;
const PEOPLE = { rami: { en: 'Rami', ar: 'رامي' }, nour: { en: 'Nour', ar: 'نور' } } as const;
const TABLE = '31';
/** How long a phone may take to hear staff's change and read the bill again. */
const LIVE_WITHIN_MS = 10_000;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  rid: string;
  hummusId: string;
  falafelId: string;
  qrToken: string;
}

let world: World;

async function staff<T>(method: 'get' | 'post' | 'patch', path: string, data?: unknown) {
  const response = await world.api[method](`${API_URL}${path}`, {
    headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

test.describe.serial('a person’s receipt @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120_000);
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    const stamp = `${localeOf()}-${String(Date.now())}`;
    await signUpOwner(await owner.newPage(), `E2E Receipt ${stamp}`);
    world = { owner, api: owner.request } as World;
    const { id: rid } = await staff<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug: `e2e-receipt-${stamp}`,
    });
    world.rid = rid;
    const base = `/v1/restaurants/${rid}`;
    await staff('patch', base, { defaultLocale: 'en', enabledLocales: ['en', 'ar'] });
    await staff('patch', base, {
      orderingMode: 'diner_direct',
      groupOrderingEnabled: true,
      lockNewJoinersDefault: false,
    });
    await staff('patch', base, { serviceChargeBps: 1_000, taxRateBps: 1_100, taxInclusive: true });
    const { id: categoryId } = await staff<{ id: string }>('post', `${base}/categories`, {
      name: { en: 'Starters', ar: 'مقبلات' },
    });
    const dish = async (name: { en: string; ar: string }, basePriceMinor: number) =>
      (await staff<{ id: string }>('post', `${base}/items`, { categoryId, name, basePriceMinor }))
        .id;
    world.hummusId = await dish(HUMMUS, 601);
    world.falafelId = await dish(FALAFEL, 450);
    await staff('post', `${base}/menu/publish`, {});
    const table = await staff<{ qrToken: string }>('post', `${base}/tables`, { label: TABLE });
    world.qrToken = table.qrToken;
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test('View receipt once it is paid, the page, WhatsApp, and after the close', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 360, height: 780 });
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const ramiPhone = await phone(browser);
    const nourPhone = await phone(browser);
    const events = watchMenuEvents(ramiPhone.page);
    const session = async () =>
      `/v1/restaurants/${world.rid}/sessions/${await sessionOf(ramiPhone.page, world.qrToken)}`;
    let path = '';

    try {
      await test.step('nothing paid yet: Rami’s bill has no receipt', async () => {
        await joinTable(ramiPhone.page, world.qrToken, TABLE, rami);
        await joinTable(nourPhone.page, world.qrToken, TABLE, nour);
        const { participants } = await staff<{
          participants: { id: string; displayName: string }[];
        }>('get', await session());
        const idOf = (name: string) => participants.find((who) => who.displayName === name)?.id;
        for (const [participantId, menuItemId] of [
          [idOf(rami), world.hummusId],
          [idOf(nour), world.falafelId],
        ]) {
          await staff('post', `${await session()}/items`, {
            participantId,
            menuItemId,
            quantity: 1,
          });
        }
        const sheet = await openTableSheet(ramiPhone.page, 'bill');
        await expect(
          sheet.getByTestId('bill-card').first().getByTestId('bill-card-total'),
        ).toContainText('$6.61', { timeout: LIVE_WITHIN_MS });
        await expect(sheet.getByTestId('view-receipt')).toHaveCount(0);
      });

      await test.step('Nour pays for both: Rami’s receipt opens beside the table', async () => {
        const { people } = await staff<{ people: { participantId: string; totalMinor: number }[] }>(
          'get',
          `${await session()}/bill`,
        );
        await staff('post', `${await session()}/payments`, {
          method: 'card',
          allocations: people.map(({ participantId, totalMinor }) => ({
            participantId,
            amountMinor: totalMinor,
          })),
          payerParticipantId: people.find((person) => person.totalMinor === 495)?.participantId,
        });
        // On one's own card alone.
        const view = ramiPhone.page.getByTestId('view-receipt');
        await expect(view).toHaveCount(1, { timeout: LIVE_WITHIN_MS });
        await expect(view).toHaveText(dinerText('table.receipt.view'));
        const [opened] = await Promise.all([ramiPhone.context.waitForEvent('page'), view.click()]);
        await expect(opened.getByTestId('receipt-name')).toHaveText(rami);
        await expect(opened).toHaveURL(/\/receipt\/[A-Za-z0-9_-]{86}$/);
        path = new URL(opened.url()).pathname;
        await opened.close();
        await expect(ramiPhone.page.getByTestId('table-sheet')).toBeVisible();
        await events.send();
        await expect.poll(() => events.types()).toContain('receipt_view');
      });

      await test.step('whoever has the link reads Rami’s part and nobody else’s', async () => {
        const response = await page.goto(path);
        const headers = response?.headers() ?? {};
        expect(headers['referrer-policy']).toBe('no-referrer');
        expect(headers['x-robots-tag']).toContain('noindex');
        expect(headers['cache-control']).toContain('no-store');
        const receipt = page.getByTestId('receipt');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
        await expect(receipt).toHaveAttribute('data-final', 'false');
        await expect(page.getByTestId('receipt-still-open')).toHaveText(
          dinerText('receipt.stillOpen'),
        );
        await expect(page.getByTestId('receipt-line')).toHaveCount(1);
        await expect(page.getByTestId('receipt-line')).toContainText(pick(HUMMUS));
        await expect(page.getByTestId('receipt-line')).toContainText('$6.01');
        await expect(page.getByTestId('receipt-sums')).toContainText('$0.60');
        // What the $6.61 holds, as the Bill tab says it (the owner, 2026-12-24).
        const vat = page.getByTestId('receipt-sums').locator('div').last();
        await expect(vat).toContainText(dinerText('receipt.taxIncluded'));
        await expect(vat).toContainText('$0.66');
        await expect(page.getByTestId('receipt-total')).toContainText('$6.61');
        await expect(page.getByTestId('receipt-total')).toContainText(
          localeOf() === 'ar' ? 'ل.ل.' : 'LBP',
        );
        await expect(page.getByTestId('receipt-status')).toHaveText(
          dinerText('receipt.status.coveredBy', { names: nour }),
        );
        await expect(receipt).not.toContainText(pick(FALAFEL));
        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          localeOf() === 'ar' ? 'rtl' : 'ltr',
        );
        await expectNoHorizontalScroll(page);
        await expectAccessible();
      });

      await test.step('Share on WhatsApp carries the summary and the link', async () => {
        const href = await page.getByTestId('receipt-share-whatsapp').getAttribute('href');
        const share = new URL(href ?? '');
        expect(share.origin + share.pathname).toBe('https://wa.me/');
        expect([...share.searchParams.keys()]).toEqual(['text']);
        const lines = (share.searchParams.get('text') ?? '').split('\n');
        expect(lines).toHaveLength(3);
        expect(lines[0]).toContain(pick(NAME));
        expect(lines[1]).toContain(rami);
        expect(lines[1]).toContain('$6.61');
        expect(new URL(lines[2] ?? '').pathname).toBe(path);
      });

      await test.step('staff close the table: the thank-you screen has it, and it is final', async () => {
        await staff('post', `${await session()}/close`, {});
        const thanks = ramiPhone.page.getByTestId('thank-you');
        await expect(thanks).toBeVisible({ timeout: LIVE_WITHIN_MS });
        await expect(thanks.getByTestId('view-receipt')).toHaveAttribute('href', path);
        await page.reload();
        await expect(page.getByTestId('receipt')).toHaveAttribute('data-final', 'true');
        await expect(page.getByTestId('receipt-still-open')).toHaveCount(0);
        await expect(page.getByTestId('receipt-total')).toContainText('$6.61');
      });

      await test.step('the other language is one tap away', async () => {
        const other = localeOf() === 'ar' ? 'en' : 'ar';
        await page
          .getByRole('button', { name: dinerText(`language.name.${other}`), exact: true })
          .click();
        await expect(page.locator('html')).toHaveAttribute('lang', other);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME[other]);
        await expect(page.getByTestId('receipt-line')).toContainText(HUMMUS[other]);
        await expect(page.getByTestId('receipt-sums')).toContainText('$0.66');
        await expectNoHorizontalScroll(page);
      });

      await test.step('it opens in the restaurant’s language on a phone that never chose one', async () => {
        const own = localeOf();
        const other = own === 'ar' ? 'en' : 'ar';
        await staff('patch', `/v1/restaurants/${world.rid}`, { defaultLocale: own });
        const stranger = await browser.newContext({
          // The browser's own language decides nothing.
          locale: own === 'ar' ? 'en-US' : 'ar-LB',
          storageState: { cookies: [], origins: [] },
        });
        try {
          const opened = await stranger.newPage();
          const shows = async (target: Page, locale: 'en' | 'ar') => {
            const html = target.locator('html');
            await expect(html).toHaveAttribute('lang', locale);
            await expect(html).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
            await expect(target.getByRole('heading', { level: 1 })).toHaveText(NAME[locale]);
            await expect(target.getByTestId('receipt-line')).toContainText(HUMMUS[locale]);
          };
          await opened.goto(path);
          await shows(opened, own);
          // The switch is at the top of the page, and what it says is kept.
          await opened
            .getByRole('button', { name: dinerText(`language.name.${other}`), exact: true })
            .click();
          await shows(opened, other);
          await opened.reload();
          await shows(opened, other);
          // The other phone chose this language above, whatever the restaurant's own is.
          await page.reload();
          await shows(page, other);
        } finally {
          await stranger.close();
        }
      });

      await test.step('a link changed by one character opens nothing', async () => {
        allowFailedRequests(404);
        // The first character is of an ID, whose every bit counts.
        const token = path.split('/')[2] ?? '';
        const changed = `${token.startsWith('A') ? 'B' : 'A'}${token.slice(1)}`;
        const response = await page.goto(`/receipt/${changed}`);
        expect(response?.status()).toBe(404);
        await expect(page.getByTestId('receipt-gone')).toBeVisible();
        await expectAccessible();
      });
      expect([...ramiPhone.errors, ...nourPhone.errors]).toEqual([]);
    } finally {
      await ramiPhone.context.close();
      await nourPhone.context.close();
    }
  });
});
