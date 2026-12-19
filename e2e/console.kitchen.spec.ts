import { randomUUID } from 'node:crypto';

import { type APIRequestContext, type Browser, type Page } from '@playwright/test';

import { API_URL, field, format, localeOf, submitPastRateLimit, text } from './console-helpers';
import { closeTableSheet, dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The kitchen display (P4-T10, ADR-064), on the seeded Beit Tayta (`pnpm db:seed`), at 1280 × 800
 * landscape, in English (kitchen-tablet) and Arabic (kitchen-tablet-ar):
 *
 * - The manager adds a table of its own for this run, gives Hassan (kitchen) a PIN and makes the
 *   browser a shared tablet; Hassan switches in, so the board, the taps and the live channel all
 *   go through the console's relay (ADR-026).
 * - Rami sends a falafel; the manager accepts it (from another browser, through the API). The
 *   order reaches the kitchen display and rings.
 * - Hassan taps the falafel: Rami's phone shows it in the kitchen; taps again: Rami's phone shows
 *   it ready. Staff serve it: it leaves the display and Rami's phone shows it served.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';
const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const MANAGER = { email: 'manager@beit-tayta.test', password: 'DemoManager!2026' };
/** Hassan, the seeded kitchen member; the seed gives him no PIN, so the manager sets one. */
const KITCHEN = { name: 'Hassan Karam', email: 'kitchen@beit-tayta.test', pin: '2580' };
const FALAFEL = { en: 'Falafel (6)', ar: 'فلافل' } as const;

const pick = (value: { en: string; ar: string }) => value[localeOf()];
const consoleHeaders = () => ({
  origin: new URL(CONSOLE_URL).origin,
  'idempotency-key': randomUUID(),
});

async function phone(browser: Browser) {
  const context = await browser.newContext({
    baseURL: DINER_URL,
    locale: localeOf() === 'ar' ? 'ar-LB' : 'en-US',
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
    storageState: {
      cookies: [
        {
          name: 'NEXT_LOCALE',
          value: localeOf(),
          domain: new URL(DINER_URL).hostname,
          path: '/',
          expires: -1,
          httpOnly: false,
          secure: false,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    },
  });
  return { context, page: await context.newPage() };
}

async function joinTable(page: Page, qrToken: string, label: string, name: string) {
  await page.goto(`/t/${qrToken}`);
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
  await page.getByTestId('table-pill').click();
  const sheet = page.getByTestId('join-sheet');
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  await sheet.getByRole('button', { name: dinerText('table.sheet.submit', { label }) }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
}

async function sendFalafel(page: Page) {
  await closeTableSheet(page);
  await page.getByRole('link', { name: pick(FALAFEL), exact: true }).click();
  const dish = page.getByRole('dialog', { name: pick(FALAFEL) });
  await dish.getByTestId('dish-add').click();
  await expect(dish).toBeHidden();
  const sheet = await openTableSheet(page, 'mine');
  await sheet.getByTestId('send-mine').click();
  const confirm = page.getByTestId('send-sheet');
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && /\/rounds$/.test(new URL(response.url()).pathname),
  );
  await confirm.getByTestId('send-confirm').click();
  expect((await answered).status()).toBe(201);
  await expect(confirm).toBeHidden();
}

/** The phone's status chip for its sent falafel. */
function falafelChip(page: Page) {
  return page
    .getByTestId('table-sheet')
    .getByTestId('my-sent')
    .getByTestId('order-line')
    .filter({ hasText: pick(FALAFEL) })
    .getByTestId('line-status');
}

/** The manager, signed in through the API in a browser context of its own. */
async function managerApi(
  browser: Browser,
): Promise<{ request: APIRequestContext; close: () => Promise<void> }> {
  const context = await browser.newContext();
  let signedIn = await context.request.post(`${API_URL}/v1/auth/sign-in/email`, {
    headers: { origin: new URL(CONSOLE_URL).origin },
    data: { email: MANAGER.email, password: MANAGER.password },
  });
  // Several specs sign seeded people in from one address: wait out the limit, as the form does.
  for (let attempt = 0; signedIn.status() === 429 && attempt < 3; attempt += 1) {
    const wait = Number(signedIn.headers()['retry-after'] ?? '5');
    await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 30) * 1000));
    signedIn = await context.request.post(`${API_URL}/v1/auth/sign-in/email`, {
      headers: { origin: new URL(CONSOLE_URL).origin },
      data: { email: MANAGER.email, password: MANAGER.password },
    });
  }
  expect(signedIn.status(), await signedIn.text()).toBe(200);
  return { request: context.request, close: () => context.close() };
}

test.describe('the kitchen display @smoke', () => {
  test('a kitchen tablet moves a dish to preparing and ready, and the diner’s phone follows', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    // 429 only if the sign-in limit is hit (several specs sign in seeded people from one IP).
    allowFailedRequests(429);
    const run = randomUUID().slice(0, 4);
    const label = `K${run}`;
    const rami = `Rami ${run}`;
    let rid = '';
    let qrToken = '';

    await test.step('the manager adds a table, gives Hassan a PIN and makes this browser a tablet', async () => {
      await page.goto('/sign-in');
      await field(page, text('auth.common.email')).fill(MANAGER.email);
      await field(page, text('auth.common.password')).fill(MANAGER.password);
      await submitPastRateLimit(page, text('auth.signIn.submit'));
      await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);
      rid = /\/r\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';

      const made = await page.request.post(`${API_URL}/v1/restaurants/${rid}/tables`, {
        headers: consoleHeaders(),
        data: { label },
      });
      expect(made.status(), await made.text()).toBe(201);
      qrToken = ((await made.json()) as { qrToken: string }).qrToken;

      const members = await page.request.get(`${API_URL}/v1/organizations/current/members`);
      expect(members.ok()).toBe(true);
      const hassan = (
        (await members.json()) as { items: { id: string; email: string }[] }
      ).items.find((member) => member.email === KITCHEN.email);
      expect(hassan).toBeDefined();
      const pin = await page.request.put(`${API_URL}/v1/members/${hassan?.id ?? ''}/pin`, {
        headers: consoleHeaders(),
        data: { pin: KITCHEN.pin },
      });
      expect(pin.status(), await pin.text()).toBe(204);

      const registered = await page.request.post(
        `${CONSOLE_URL}/v1/restaurants/${rid}/staff-devices`,
        { headers: consoleHeaders(), data: { name: `Kitchen tablet ${run}` } },
      );
      expect(registered.status(), await registered.text()).toBe(201);
      const device = (await registered.json()) as {
        id: string;
        name: string;
        restaurantId: string;
      };
      await page.evaluate((value) => {
        window.localStorage.setItem('radd.staffDevice', JSON.stringify(value));
      }, device);
    });

    await test.step('Hassan switches in with his PIN and sees the kitchen display', async () => {
      await page.goto('/switch');
      await page.getByTestId('switch-member').filter({ hasText: KITCHEN.name }).click();
      await field(page, text('switch.pin')).fill(KITCHEN.pin);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/kitchen$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(text('nav.kitchen'));
      const display = page.getByTestId('kitchen-display');
      await expect(display).toHaveAttribute('data-live', 'live');
      await expect(display).toHaveAttribute('data-theme', 'dark');
      // A tap lets the tablet play sound, as on a real tablet.
      await page.getByRole('heading', { level: 1 }).click();
      await expectAccessible();
    });

    const ramiPhone = await phone(browser);
    const manager = await managerApi(browser);
    try {
      await test.step('Rami’s falafel, once staff accept it, reaches the kitchen and rings', async () => {
        await joinTable(ramiPhone.page, qrToken, label, rami);
        const chimes = Number(
          (await page.getByTestId('kitchen-display').getAttribute('data-chimes')) ?? '0',
        );
        await sendFalafel(ramiPhone.page);

        const floor = await manager.request.get(`${API_URL}/v1/restaurants/${rid}/live`);
        expect(floor.ok()).toBe(true);
        const waiting = (
          (await floor.json()) as {
            pendingRounds: { round: { id: string }; tableLabel: string; items: { id: string }[] }[];
          }
        ).pendingRounds.find((round) => round.tableLabel === label);
        expect(waiting).toBeDefined();
        const decided = await manager.request.post(
          `${API_URL}/v1/restaurants/${rid}/rounds/${waiting?.round.id ?? ''}/decide`,
          {
            headers: consoleHeaders(),
            data: {
              decisions: (waiting?.items ?? []).map((item) => ({ itemId: item.id, accept: true })),
              kitchenNote: `Table ${label} is in a hurry`,
            },
          },
        );
        expect(decided.status(), await decided.text()).toBe(200);

        const ticket = page.locator(`[data-testid="kitchen-ticket"][data-table="${label}"]`);
        await expect(ticket).toBeVisible({ timeout: 10_000 });
        await expect(ticket).toContainText(format('kitchen.ticket.title', { label }));
        await expect(ticket).toContainText(`Table ${label} is in a hurry`);
        await expect(ticket).toContainText(rami);
        await expect(ticket).toHaveAttribute('data-tone', 'normal');
        await expect(page.getByTestId('kitchen-display')).toHaveAttribute(
          'data-chimes',
          String(chimes + 1),
        );
        await openTableSheet(ramiPhone.page, 'mine');
        await expect(falafelChip(ramiPhone.page)).toHaveAttribute('data-chip', 'kitchen');
        await expectAccessible();
      });

      await test.step('a tap starts the falafel and a second tap makes it ready on Rami’s phone', async () => {
        const ticket = page.locator(`[data-testid="kitchen-ticket"][data-table="${label}"]`);
        const line = ticket.getByTestId('kitchen-line');
        await line.click();
        await expect(line).toHaveAttribute('data-status', 'preparing');
        await expect(falafelChip(ramiPhone.page)).toHaveAttribute('data-chip', 'kitchen');

        // Undo goes back a step, and the next tap moves it on again.
        await ticket.getByTestId('kitchen-undo').click();
        await expect(line).toHaveAttribute('data-status', 'accepted');
        await line.click();
        await expect(line).toHaveAttribute('data-status', 'preparing');

        await line.click();
        await expect(line).toHaveAttribute('data-status', 'ready');
        await expect(ticket).toHaveAttribute('data-ready', 'true');
        await expect(ticket.getByTestId('kitchen-bump')).toHaveCount(0);
        await expect(falafelChip(ramiPhone.page)).toHaveAttribute('data-chip', 'ready', {
          timeout: 5_000,
        });
        await expectAccessible();
      });

      await test.step('staff serve it: it leaves the display and Rami’s phone shows it served', async () => {
        const floor = await manager.request.get(`${API_URL}/v1/restaurants/${rid}/live`);
        const ready = (
          (await floor.json()) as { readyLines: { item: { id: string }; tableLabel: string }[] }
        ).readyLines.filter((each) => each.tableLabel === label);
        expect(ready).toHaveLength(1);
        const served = await manager.request.post(
          `${API_URL}/v1/restaurants/${rid}/session-items/${ready[0]?.item.id ?? ''}/served`,
          { headers: consoleHeaders() },
        );
        expect(served.status(), await served.text()).toBe(200);
        await expect(
          page.locator(`[data-testid="kitchen-ticket"][data-table="${label}"]`),
        ).toHaveCount(0);
        await expect(falafelChip(ramiPhone.page)).toHaveAttribute('data-chip', 'served');
      });
    } finally {
      await ramiPhone.context.close();
      await manager.close();
    }
  });
});
