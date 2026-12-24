import { randomUUID } from 'node:crypto';

import { type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';

import {
  API_URL,
  field,
  format,
  latestCode,
  latestMail,
  localeOf,
  PASSWORD,
  signUpOwner,
  submitPastRateLimit,
  text,
  uniqueEmail,
} from './console-helpers';
import { closeTableSheet, dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The group ordering suite (P4-T14, TESTING §4 "Group ordering"), in English (tablet-console)
 * and Arabic (tablet-console-ar): a staff tablet at 1024 px and up to three phones at 360 px, on a
 * restaurant of its own that one new owner builds through the API (hummus, falafel, ayran and
 * fries; diners order with staff approval; group ordering on; tables open to join). The owner
 * invites a waiter and a cook, who sign up in their own browsers: the test's page is the waiter's
 * floor, and a browser of the cook's shows the kitchen display (owners have no kitchen display).
 *
 * - 1. Three diners, two rounds (`@smoke`): Rami, Nour and Lina join; Rami is host. Nour shares a
 *   hummus with both and sends her own; Rami and Lina say they are ready and Rami sends everyone's
 *   ready orders. Staff accept Nour's order and decline Lina's ayran with a reason; the kitchen
 *   makes both orders ready and staff serve them. Every phone's Table tab shows the same lines
 *   with the same live status at each step, and the reason under the ayran. Last, the table's
 *   tile opens its detail. Along the way it saves the demo checkpoint's pictures (`demoShot`).
 * - 2. Concurrent first join on an empty table (`@smoke`): three phones join at the same moment;
 *   one session, one host, three people on every phone and on the floor.
 * - 3. Item 86'd while in drafts (`@smoke`): Rami sends fries with a hummus, Nour keeps fries in
 *   her drafts; the kitchen switches fries off. Nour's draft says "No longer available" and her
 *   send is off; the floor flags Rami's waiting order, whose review starts the fries declined
 *   with "Sorry, this dish just sold out.", which Rami's phone then shows.
 * - 5. Locked table: the host locks the table, lets one phone in, and a third phone nobody
 *   answers is turned away when its 120 seconds run out (the worker's `sessions.join_timeout`).
 *   5b (`@smoke`): staff let a waiting phone in from the table's detail (ADR-059).
 * - 7. Reconnect: one phone loses its connection; the others add, share and get ready meanwhile;
 *   when it reconnects its table is the same as theirs.
 * - 8. Idempotency (`@smoke`): the phone's add and its send each reach the API twice with the same
 *   `Idempotency-Key`; the second answer is the first one replayed, and there is one line and one
 *   order.
 *
 * Scenarios 4 (a price changed between add and send) and 10 (a guest created by staff, items
 * moved between people) are in `diner.table.spec.ts` ("sending: …") and
 * `console.floor-table.spec.ts`, tagged `@group` too; 6 (the bill) and 9 (a closed session's old
 * tab) need the bill (Phase 5). The tests marked `@smoke` run in CI's `e2e-smoke` job on every
 * push; the others in its `e2e-group` job (`--grep @group --grep-invert @smoke`).
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';
const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Group House', ar: 'بيت المجموعة' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
const FALAFEL = { en: 'Falafel', ar: 'فلافل' } as const;
const AYRAN = { en: 'Ayran', ar: 'عيران' } as const;
const FRIES = { en: 'Fries', ar: 'بطاطا' } as const;
const PEOPLE = {
  rami: { en: 'Rami', ar: 'رامي' },
  nour: { en: 'Nour', ar: 'نور' },
  lina: { en: 'Lina', ar: 'لينا' },
  karim: { en: 'Karim', ar: 'كريم' },
} as const;
/** How long a phone may take to hear another phone's or staff's change. */
const LIVE_WITHIN_MS = 10_000;

const pick = (value: { en: string; ar: string }) => value[localeOf()];

type Cookies = Awaited<ReturnType<BrowserContext['storageState']>>['cookies'];

interface World {
  owner: BrowserContext;
  rid: string;
  friesId: string;
  /** The waiter's and the cook's sign-ins, without a language cookie. */
  waiter: Cookies;
  cook: Cookies;
}

let world: World;

async function write<T>(method: 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const response = await world.owner.request[method](`${API_URL}${path}`, {
    headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** A new table of the test's restaurant, so no two tests or runs share one. */
async function newTable(prefix: string): Promise<{ label: string; qrToken: string }> {
  const label = `${prefix}${randomUUID().slice(0, 4)}`;
  const { qrToken } = await write<{ qrToken: string }>(
    'post',
    `/v1/restaurants/${world.rid}/tables`,
    { label },
  );
  return { label, qrToken };
}

interface FloorRead {
  tables: { label: string; session: { participantCount: number } | null }[];
  pendingRounds: { round: { id: string }; tableLabel: string }[];
}

/** The floor as staff read it now. */
async function floorRead(): Promise<FloorRead> {
  const response = await world.owner.request.get(`${API_URL}/v1/restaurants/${world.rid}/live`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as FloorRead;
}

/**
 * A member of the owner's organisation: the owner invites them with `role`, and they sign up in a
 * browser of their own from the invitation's link. Returns their sign-in. The new browser takes
 * the project's settings, its language cookie included, so the pages are in the test's language.
 */
async function newMember(
  browser: Browser,
  role: 'staff' | 'kitchen',
  name: string,
): Promise<Cookies> {
  const email = uniqueEmail(`${localeOf()}-${role}`);
  await write('post', '/v1/invitations', { email, role });
  const context = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
  try {
    const page = await context.newPage();
    const mail = await latestMail(page, email, (body) => body.includes('/accept-invitation/'));
    const link = /\/accept-invitation\/[0-9a-f-]{36}/.exec(mail)?.[0] ?? '';
    expect(link).not.toBe('');
    await page.goto(link);
    await page.getByRole('link', { name: text('auth.invitation.signUp') }).click();
    await expect(page).toHaveURL(/\/sign-up\?/);
    await field(page, text('auth.common.name')).fill(name);
    await field(page, text('auth.common.email')).fill(email);
    await field(page, text('auth.common.password')).fill(PASSWORD);
    await submitPastRateLimit(page, text('auth.signUp.submit'));
    await expect(page).toHaveURL(/\/verify-email\?/);
    await field(page, text('auth.common.code')).fill(await latestCode(page, email));
    await submitPastRateLimit(page, text('auth.verifyEmail.submit'));
    await expect(page).toHaveURL(/\/accept-invitation\//);
    await page.getByRole('button', { name: text('auth.invitation.accept') }).click();
    await expect(page).toHaveURL(role === 'staff' ? /\/floor$/ : /\/kitchen$/);
    const { cookies } = await context.storageState();
    return cookies.filter((cookie) => cookie.name !== 'NEXT_LOCALE');
  } finally {
    await context.close();
  }
}

/** The cook's kitchen display, in a browser of its own, in the test's language. */
async function openKitchen(browser: Browser) {
  const context = await browser.newContext({
    baseURL: CONSOLE_URL,
    locale: localeOf() === 'ar' ? 'ar-LB' : 'en-US',
    viewport: { width: 1280, height: 800 },
  });
  await context.addCookies([
    ...world.cook,
    {
      name: 'NEXT_LOCALE',
      value: localeOf(),
      domain: new URL(CONSOLE_URL).hostname,
      path: '/',
      expires: -1,
      httpOnly: false,
      secure: false,
      sameSite: 'Lax',
    },
  ]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/kitchen?r=${world.rid}`);
  await expect(page.getByTestId('kitchen-display')).toHaveAttribute('data-live', 'live');
  return { page, context, errors };
}

interface Phone {
  page: Page;
  context: BrowserContext;
  errors: string[];
}

/**
 * A phone: its own browser context at 360 px in the test's language. Its console errors fail the
 * test, except the statuses it provokes on purpose and, once `offline` is set, the requests the
 * browser could not send while offline.
 */
async function phone(
  browser: Browser,
  options: { allowed?: number[]; offline?: boolean } = {},
): Promise<Phone> {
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
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const status = /Failed to load resource: .*status of (\d{3})/.exec(message.text())?.[1];
    if (status && options.allowed?.includes(Number(status))) return;
    if (options.offline && /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(message.text())) {
      return;
    }
    errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return { page, context, errors };
}

async function phones(browser: Browser, count: number): Promise<Phone[]> {
  const made: Phone[] = [];
  for (let index = 0; index < count; index += 1) made.push(await phone(browser));
  return made;
}

/** Opens the table's page and waits for its live connection. */
async function openTable(page: Page, qrToken: string): Promise<void> {
  await page.goto(`/t/${qrToken}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
}

/** Fills the join sheet with a name and sends it, without waiting for the answer. */
async function askToJoin(page: Page, label: string, name: string): Promise<void> {
  await page.getByTestId('table-pill').click();
  const sheet = page.getByTestId('join-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  await sheet.getByRole('button', { name: dinerText('table.sheet.submit', { label }) }).click();
}

async function joinTable(page: Page, table: { label: string; qrToken: string }, name: string) {
  await openTable(page, table.qrToken);
  await askToJoin(page, table.label, name);
  await expect(page.getByTestId('join-sheet')).toBeHidden();
  await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
}

/** Adds one of a dish from the menu, with the table sheet closed. */
async function addDish(page: Page, dish: { en: string; ar: string }) {
  await closeTableSheet(page);
  await page.getByRole('link', { name: pick(dish), exact: true }).click();
  const sheet = page.getByRole('dialog', { name: pick(dish) });
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('dish-add').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('draft-notice')).toHaveText(
    dinerText('table.drafts.added', { name: pick(dish) }),
  );
}

/** The phone's draft line for a dish, in **Mine**. */
function draftLine(page: Page, dish: { en: string; ar: string }) {
  return page
    .getByTestId('table-sheet')
    .getByTestId('my-drafts')
    .getByTestId('draft-line')
    .filter({ hasText: pick(dish) });
}

/** Shares the phone's draft of a dish with the people named, in equal parts. */
async function shareWith(page: Page, dish: { en: string; ar: string }, names: string[]) {
  await openTableSheet(page, 'mine');
  await draftLine(page, dish)
    .getByRole('button', { name: dinerText('table.drafts.shareLabel', { name: pick(dish) }) })
    .click();
  const sheet = page.getByTestId('share-sheet');
  await expect(sheet).toBeVisible();
  for (const name of names) {
    await sheet.getByTestId('share-person').filter({ hasText: name }).getByRole('checkbox').check();
  }
  await sheet.getByTestId('share-save').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('draft-notice')).toHaveText(
    dinerText('table.drafts.shared', { name: pick(dish) }),
  );
}

/** Turns the phone's "I'm ready" on. */
async function getReady(page: Page) {
  const sheet = await openTableSheet(page, 'mine');
  const ready = sheet.getByTestId('ready-switch');
  await ready.click();
  await expect(ready).toHaveAttribute('aria-checked', 'true');
}

/** Confirms the open send sheet and waits for the API's 201. */
async function confirmSend(page: Page) {
  const confirm = page.getByTestId('send-sheet');
  await expect(confirm).toBeVisible();
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && /\/rounds$/.test(new URL(response.url()).pathname),
  );
  await confirm.getByTestId('send-confirm').click();
  expect((await answered).status()).toBe(201);
  await expect(confirm).toBeHidden();
}

async function sendMine(page: Page) {
  const sheet = await openTableSheet(page, 'mine');
  await sheet.getByTestId('send-mine').click();
  await confirmSend(page);
}

/**
 * Every line of the table as a phone's Table tab shows it, sorted: whose it is (by the person's
 * id, the same on every phone), the dish and its status. Shared portions are left out: they are
 * the owner's line seen again.
 */
async function tableLines(page: Page): Promise<string[]> {
  await openTableSheet(page, 'table');
  const lines = await page
    .getByTestId('table-sheet')
    .getByTestId('person-group')
    .evaluateAll((groups) =>
      groups.flatMap((group) =>
        Array.from(group.querySelectorAll<HTMLElement>('[data-testid="order-line"]')).map(
          (line) =>
            `${group.dataset.personId ?? ''}|${
              line.querySelector('[data-testid="order-line-name"]')?.textContent ?? ''
            }|${line.dataset.status ?? ''}`,
        ),
      ),
    );
  return lines.sort();
}

/** The dishes and their statuses in a phone's Table tab, without whose they are. */
async function dishStatuses(page: Page): Promise<string[]> {
  return (await tableLines(page)).map((line) => line.split('|').slice(1).join(':')).sort();
}

/** Waits until every phone's Table tab shows `expected` and they all show the same lines. */
async function expectTables([first, ...others]: Phone[], expected: string[]) {
  if (!first) throw new Error('no phone to look at');
  const sorted = [...expected].sort();
  for (const each of [first, ...others]) {
    await expect.poll(() => dishStatuses(each.page), { timeout: LIVE_WITHIN_MS }).toEqual(sorted);
  }
  const lines = await tableLines(first.page);
  for (const each of others) expect(await tableLines(each.page)).toEqual(lines);
}

const line = (dish: { en: string; ar: string }, status: string) => `${pick(dish)}:${status}`;

/**
 * Review pictures for the Phase 4 demo checkpoint (CLAUDE §2.5), not a check of behaviour:
 * scenario 1 saves the phones, the floor and the kitchen at each step under
 * `demo-screens/phase-04/<project>/` (outside `test-results/`, which the next Playwright run in the
 * same CI job empties). CI uploads that folder with the `demo-screens` artifact on pull requests.
 * A picture that cannot be taken is noted on the test and skipped, never a failure.
 */
let demoShots = 0;
async function demoShot(page: Page, name: string): Promise<void> {
  try {
    await page.evaluate(() => document.fonts.ready);
    // Let a sheet's slide finish so the picture shows where it stops.
    await page.waitForTimeout(400);
    demoShots += 1;
    const folder = `demo-screens/phase-04/${test.info().project.name}`;
    await page.screenshot({ path: `${folder}/${String(demoShots).padStart(2, '0')}-${name}.png` });
  } catch (error) {
    test
      .info()
      .annotations.push({ type: 'demo picture skipped', description: `${name}: ${String(error)}` });
  }
}

/** The waiter's floor in the test's page, live. */
async function openFloor(page: Page) {
  await page.goto(`/floor?r=${world.rid}`);
  const live = page.getByTestId('live-floor');
  await expect(live).toHaveAttribute('data-live', 'live');
}

/** The waiting order a person sent, on the floor. */
function roundFrom(page: Page, label: string, name: string) {
  return page
    .locator(`[data-testid="floor-round"][data-table="${label}"]`)
    .filter({ hasText: format('floor.round.from', { name }) });
}

/** Lets a request through twice with the same headers (the same key) and answers the second. */
function sendTwice(answers: { status: number; replayed: string | undefined; body: string }[]) {
  return async (route: Route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await route.fetch();
      answers.push({
        status: response.status(),
        replayed: response.headers()['idempotent-replayed'],
        body: await response.text(),
      });
      if (attempt === 1) await route.fulfill({ response });
    }
  };
}

test.describe.serial('group ordering @group', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(240_000);
    const stamp = `${localeOf()}-${String(Date.now())}-${randomUUID().slice(0, 4)}`;
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    await signUpOwner(await owner.newPage(), `E2E Group ${stamp}`);
    world = { owner } as World;

    const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug: `e2e-group-${stamp}`.toLowerCase(),
    });
    world.rid = rid;
    await write('patch', `/v1/restaurants/${rid}`, {
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      orderingMode: 'diner_with_approval',
      groupOrderingEnabled: true,
      lockNewJoinersDefault: false,
    });
    const { id: categoryId } = await write<{ id: string }>(
      'post',
      `/v1/restaurants/${rid}/categories`,
      { name: { en: 'Mezze', ar: 'مازة' } },
    );
    const dish = (name: { en: string; ar: string }, basePriceMinor: number) =>
      write<{ id: string }>('post', `/v1/restaurants/${rid}/items`, {
        categoryId,
        name,
        basePriceMinor,
      });
    await dish(HUMMUS, 600);
    await dish(FALAFEL, 450);
    await dish(AYRAN, 200);
    world.friesId = (await dish(FRIES, 350)).id;
    await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
    world.waiter = await newMember(browser, 'staff', 'Rita Waiter');
    world.cook = await newMember(browser, 'kitchen', 'Hassan Cook');
  });

  test.beforeEach(async ({ page }) => {
    // The test's page is the waiter's: the same sign-in, in the project's language.
    await page.context().addCookies(world.waiter);
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test('1. three diners, two rounds: shared, sent, accepted and declined, made and served @smoke', async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const run = randomUUID().slice(0, 4);
    const table = await newTable('G');
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const lina = pick(PEOPLE.lina);
    const reason = localeOf() === 'ar' ? `نفد العيران ${run}` : `No ayran tonight ${run}`;
    const all = await phones(browser, 3);
    const [a, b, c] = all as [Phone, Phone, Phone];
    let cook: Awaited<ReturnType<typeof openKitchen>> | undefined;
    try {
      await test.step('Rami, Nour and Lina join; Rami is host', async () => {
        await openFloor(page);
        await joinTable(a.page, table, rami);
        await joinTable(b.page, table, nour);
        await joinTable(c.page, table, lina);
        await expect(a.page.getByTestId('table-pill')).toHaveAttribute('data-join', 'host');
        for (const each of all) {
          await expect(each.page.getByTestId('table-pill')).toHaveAttribute('data-count', '3', {
            timeout: LIVE_WITHIN_MS,
          });
        }
        await demoShot(a.page, 'phone-rami-joined-as-host');
      });

      await test.step('Nour shares a hummus with Rami and Lina and sends her own order', async () => {
        await addDish(b.page, HUMMUS);
        await shareWith(b.page, HUMMUS, [rami, lina]);
        for (const other of [a.page, c.page]) {
          await openTableSheet(other, 'mine');
          await expect(other.getByTestId('shared-with-me').getByTestId('shared-line')).toHaveCount(
            1,
            { timeout: LIVE_WITHIN_MS },
          );
        }
        await sendMine(b.page);
        await expectTables(all, [line(HUMMUS, 'pending_approval')]);
        await demoShot(b.page, 'phone-nour-table-tab-waiting');
      });

      await test.step('Rami and Lina get ready; Rami sends everyone’s ready orders', async () => {
        await addDish(a.page, FALAFEL);
        await addDish(c.page, FALAFEL);
        await addDish(c.page, AYRAN);
        await getReady(c.page);
        await getReady(a.page);
        const sheet = await openTableSheet(a.page, 'table');
        await expect(sheet.getByTestId('ready-count')).toHaveText(
          dinerText('table.order.readyCount', { ready: '2', of: '3' }),
          { timeout: LIVE_WITHIN_MS },
        );
        await sheet.getByTestId('send-all-ready').click();
        const confirm = a.page.getByTestId('send-sheet');
        await expect(confirm).toHaveAttribute('data-mode', 'all_ready');
        await expect(confirm.getByTestId('send-group')).toHaveCount(2);
        await demoShot(a.page, 'phone-rami-sends-everyones-ready-orders');
        await confirmSend(a.page);
        await expectTables(all, [
          line(HUMMUS, 'pending_approval'),
          line(FALAFEL, 'pending_approval'),
          line(FALAFEL, 'pending_approval'),
          line(AYRAN, 'pending_approval'),
        ]);
      });

      await test.step('staff accept Nour’s order and decline Lina’s ayran with a reason', async () => {
        const first = roundFrom(page, table.label, nour);
        await expect(first).toBeVisible({ timeout: LIVE_WITHIN_MS });
        await expect(roundFrom(page, table.label, rami)).toBeVisible({ timeout: LIVE_WITHIN_MS });
        await demoShot(page, 'floor-two-orders-waiting');
        await first
          .getByRole('button', { name: text('floor.round.acceptAll'), exact: true })
          .click();
        await expect(first).toHaveCount(0);

        const second = roundFrom(page, table.label, rami);
        await expect(second.getByTestId('floor-line')).toHaveCount(3);
        await second.getByRole('button', { name: text('floor.round.review'), exact: true }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        const ayran = dialog.getByTestId('decide-line').filter({ hasText: pick(AYRAN) });
        await ayran.getByRole('radio', { name: text('floor.decide.decline') }).click();
        await ayran.getByRole('textbox').fill(reason);
        await demoShot(page, 'floor-review-decline-ayran');
        await dialog
          .getByRole('button', {
            name: format('floor.decide.submit.some', { accepted: 2, total: 3 }),
          })
          .click();
        await expect(dialog).toBeHidden();
        await expect(second).toHaveCount(0);

        await expectTables(all, [
          line(HUMMUS, 'accepted'),
          line(FALAFEL, 'accepted'),
          line(FALAFEL, 'accepted'),
          line(AYRAN, 'rejected'),
        ]);
        // The reason is under the ayran on every phone, Lina's own order included.
        for (const each of all) {
          const ayranLine = each.page
            .getByTestId('table-sheet')
            .getByTestId('order-line')
            .filter({ hasText: pick(AYRAN) });
          await expect(ayranLine.getByTestId('line-status')).toHaveAttribute(
            'data-chip',
            'notAccepted',
          );
          await expect(ayranLine.getByTestId('line-reason')).toHaveText(
            dinerText('table.order.reason', { reason }),
          );
        }
        await demoShot(c.page, 'phone-lina-ayran-declined-with-reason');
      });

      await test.step('the kitchen makes both orders ready', async () => {
        cook = await openKitchen(browser);
        const kitchen = cook.page;
        const tickets = kitchen.locator(
          `[data-testid="kitchen-ticket"][data-table="${table.label}"]`,
        );
        await expect(tickets).toHaveCount(2);
        await demoShot(kitchen, 'kitchen-two-orders');
        for (let index = 0; index < 2; index += 1) {
          const ticket = tickets.filter({ has: kitchen.getByTestId('kitchen-bump') }).first();
          await ticket.getByTestId('kitchen-bump').click();
          await expect(tickets.filter({ has: kitchen.getByTestId('kitchen-bump') })).toHaveCount(
            1 - index,
          );
        }
        await expect(kitchen.getByTestId('kitchen-line')).toHaveCount(3);
        await demoShot(kitchen, 'kitchen-all-ready');
        await expectTables(all, [
          line(HUMMUS, 'ready'),
          line(FALAFEL, 'ready'),
          line(FALAFEL, 'ready'),
          line(AYRAN, 'rejected'),
        ]);
      });

      await test.step('staff serve the three dishes from the floor', async () => {
        const ready = page.locator(`[data-testid="floor-ready-line"][data-table="${table.label}"]`);
        await expect(ready).toHaveCount(3, { timeout: LIVE_WITHIN_MS });
        await demoShot(page, 'floor-ready-to-serve');
        for (let left = 3; left > 0; left -= 1) {
          await ready.first().getByRole('button').click();
          await expect(ready).toHaveCount(left - 1);
        }
        await expectTables(all, [
          line(HUMMUS, 'served'),
          line(FALAFEL, 'served'),
          line(FALAFEL, 'served'),
          line(AYRAN, 'rejected'),
        ]);
        const kitchen = cook?.page;
        if (!kitchen) throw new Error('the kitchen display is not open');
        await expect(
          kitchen.locator(`[data-testid="kitchen-ticket"][data-table="${table.label}"]`),
        ).toHaveCount(0, { timeout: LIVE_WITHIN_MS });
        await demoShot(a.page, 'phone-rami-table-tab-served');
      });

      await test.step('the table’s tile opens its detail', async () => {
        const tile = page.getByTestId('floor-table-link').filter({
          has: page.locator(`[data-testid="floor-table"][data-table="${table.label}"]`),
        });
        await tile.click();
        await expect(page).toHaveURL(/\/floor\/sessions\/[0-9a-f-]{36}\?r=/);
        await expect(page.getByTestId('table-detail')).toHaveAttribute('data-live', 'live');
        await expect(page.getByTestId('detail-person')).toHaveCount(3);
        await demoShot(page, 'table-detail');
      });
      for (const each of all) expect(each.errors).toEqual([]);
      expect(cook?.errors).toEqual([]);
    } finally {
      await cook?.context.close();
      for (const each of all) await each.context.close();
    }
  });

  test('2. three phones join an empty table at the same moment: one session, one host @smoke', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const table = await newTable('C');
    const names = [pick(PEOPLE.rami), pick(PEOPLE.nour), pick(PEOPLE.lina)];
    const all = await phones(browser, 3);
    try {
      for (const each of all) await openTable(each.page, table.qrToken);
      // Every sheet filled first, then the three joins sent together.
      for (const [index, each] of all.entries()) {
        await each.page.getByTestId('table-pill').click();
        await each.page
          .getByTestId('join-sheet')
          .getByLabel(dinerText('table.sheet.name'))
          .fill(names[index] ?? '');
      }
      const submit = dinerText('table.sheet.submit', { label: table.label });
      await Promise.all(
        all.map((each) =>
          each.page.getByTestId('join-sheet').getByRole('button', { name: submit }).click(),
        ),
      );
      for (const each of all) {
        await expect(each.page.getByTestId('join-sheet')).toBeHidden();
        await expect(each.page.getByTestId('table-pill')).toHaveAttribute('data-count', '3', {
          timeout: LIVE_WITHIN_MS,
        });
      }
      const roles = await Promise.all(
        all.map((each) => each.page.getByTestId('table-pill').getAttribute('data-join')),
      );
      expect(roles.filter((role) => role === 'host')).toHaveLength(1);
      expect(roles.filter((role) => role === 'in')).toHaveLength(2);

      // The same three people (the same ids) on every phone: one session, not two.
      const people = async (each: Phone) => {
        await openTableSheet(each.page, 'table');
        return (
          await each.page
            .getByTestId('table-sheet')
            .getByTestId('person-group')
            .evaluateAll((groups) => groups.map((group) => group.dataset.personId ?? ''))
        ).sort();
      };
      const first = await people(all[0] as Phone);
      expect(first).toHaveLength(3);
      for (const each of all.slice(1)) expect(await people(each)).toEqual(first);

      // Staff see one table with three people.
      const seated = (await floorRead()).tables.find((each) => each.label === table.label);
      expect(seated?.session?.participantCount).toBe(3);
      await openFloor(page);
      await expect(
        page.locator(`[data-testid="floor-table"][data-table="${table.label}"]`),
      ).toHaveAttribute('data-state', 'seated');
      for (const each of all) expect(each.errors).toEqual([]);
    } finally {
      for (const each of all) await each.context.close();
    }
  });

  test('3. a dish switched off while in drafts: send blocked, the waiting order flagged @smoke', async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const table = await newTable('S');
    const rami = pick(PEOPLE.rami);
    const all = await phones(browser, 2);
    const [a, b] = all as [Phone, Phone];
    const soldOut = text('floor.decide.soldOutReason');
    try {
      await openFloor(page);
      await joinTable(a.page, table, rami);
      await joinTable(b.page, table, pick(PEOPLE.nour));
      await addDish(a.page, FRIES);
      await addDish(a.page, HUMMUS);
      await sendMine(a.page);
      await addDish(b.page, FRIES);
      const sheet = await openTableSheet(b.page, 'mine');
      await expect(sheet.getByTestId('send-mine')).toBeEnabled();
      const waiting = roundFrom(page, table.label, rami);
      await expect(waiting).toBeVisible({ timeout: LIVE_WITHIN_MS });

      await write('patch', `/v1/restaurants/${world.rid}/items/${world.friesId}/availability`, {
        isAvailable: false,
      });

      // Nour's fries are no longer available, and her send stays off until she changes them.
      await expect(draftLine(b.page, FRIES)).toHaveAttribute('data-unavailable', 'true', {
        timeout: LIVE_WITHIN_MS,
      });
      await expect(draftLine(b.page, FRIES).getByTestId('draft-unavailable')).toContainText(
        dinerText('table.drafts.unavailable'),
      );
      await expect(sheet.getByTestId('send-mine')).toBeDisabled();
      await expect(sheet.getByTestId('send-hint')).toHaveText(dinerText('table.send.blockedHint'));

      // Rami's waiting order is flagged on the floor; its review starts the fries declined.
      const fries = waiting.getByTestId('floor-line').filter({ hasText: pick(FRIES) });
      await expect(fries).toContainText(text('floor.round.soldOut'), { timeout: LIVE_WITHIN_MS });
      await expect(
        waiting.getByTestId('floor-line').filter({ hasText: pick(HUMMUS) }),
      ).not.toContainText(text('floor.round.soldOut'));
      await waiting.getByRole('button', { name: text('floor.round.review'), exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      const decide = dialog.getByTestId('decide-line').filter({ hasText: pick(FRIES) });
      await expect(decide.getByRole('radio', { name: text('floor.decide.decline') })).toBeChecked();
      await expect(decide.getByRole('textbox')).toHaveValue(soldOut);
      await dialog
        .getByRole('button', {
          name: format('floor.decide.submit.some', { accepted: 1, total: 2 }),
        })
        .click();
      await expect(dialog).toBeHidden();

      // Rami's phone: the fries not accepted, with the reason; the hummus in the kitchen.
      const mine = await openTableSheet(a.page, 'mine');
      const sentFries = mine
        .getByTestId('my-sent')
        .getByTestId('order-line')
        .filter({ hasText: pick(FRIES) });
      await expect(sentFries.getByTestId('line-status')).toHaveAttribute(
        'data-chip',
        'notAccepted',
        { timeout: LIVE_WITHIN_MS },
      );
      await expect(sentFries.getByTestId('line-reason')).toHaveText(
        dinerText('table.order.reason', { reason: soldOut }),
      );

      // Nour takes the fries off: nothing left that cannot be sent.
      await draftLine(b.page, FRIES)
        .getByRole('button', {
          name: dinerText('table.drafts.removeLabel', { name: pick(FRIES) }),
        })
        .click();
      await expect(draftLine(b.page, FRIES)).toHaveCount(0);
      for (const each of all) expect(each.errors).toEqual([]);
    } finally {
      await write('patch', `/v1/restaurants/${world.rid}/items/${world.friesId}/availability`, {
        isAvailable: true,
      });
      for (const each of all) await each.context.close();
    }
  });

  test('5. a locked table: one phone let in, another turned away when nobody answers in time', async ({
    browser,
  }) => {
    // The worker turns a request away 120 s after it was made (JOIN_APPROVAL_TIMEOUT_SECONDS).
    test.setTimeout(300_000);
    const table = await newTable('L');
    const host = await phone(browser);
    const waiting = await phone(browser);
    // A person turned away reads 403 for where it stands.
    const late = await phone(browser, { allowed: [403] });
    const all = [host, waiting, late];
    try {
      await joinTable(host.page, table, pick(PEOPLE.rami));
      const own = await openTableSheet(host.page, 'table');
      const lock = own.getByTestId('lock-switch');
      await lock.click();
      await expect(lock).toHaveAttribute('aria-checked', 'true');
      await closeTableSheet(host.page);

      // Nour waits, and the host lets her in.
      await openTable(waiting.page, table.qrToken);
      await askToJoin(waiting.page, table.label, pick(PEOPLE.nour));
      await expect(waiting.page.getByTestId('join-sheet')).toHaveAttribute('data-phase', 'waiting');
      const requests = host.page.getByTestId('join-requests');
      const nour = requests.getByTestId('join-request').filter({ hasText: pick(PEOPLE.nour) });
      await expect(nour).toBeVisible({ timeout: LIVE_WITHIN_MS });
      await nour.getByRole('button', { name: dinerText('table.requests.approve') }).click();
      await expect(waiting.page.getByTestId('table-pill')).toHaveAttribute('data-join', 'in', {
        timeout: LIVE_WITHIN_MS,
      });

      // Karim waits; nobody answers.
      await openTable(late.page, table.qrToken);
      await askToJoin(late.page, table.label, pick(PEOPLE.karim));
      const lateSheet = late.page.getByTestId('join-sheet');
      await expect(lateSheet).toHaveAttribute('data-phase', 'waiting');
      const asked = Date.now();
      const karim = requests.getByTestId('join-request').filter({ hasText: pick(PEOPLE.karim) });
      await expect(karim).toBeVisible({ timeout: LIVE_WITHIN_MS });

      // Turned away once the 120 s are up, and not before.
      await expect(lateSheet).toHaveAttribute('data-phase', 'turnedAway', { timeout: 170_000 });
      expect(Date.now() - asked).toBeGreaterThanOrEqual(115_000);
      await expect(lateSheet.getByRole('heading')).toHaveText(dinerText('table.turnedAway.title'));
      await expect(karim).toHaveCount(0, { timeout: LIVE_WITHIN_MS });
      await expect(host.page.getByTestId('table-pill')).toHaveAttribute('data-count', '2');
      for (const each of all) expect(each.errors).toEqual([]);
    } finally {
      for (const each of all) await each.context.close();
    }
  });

  test('5b. a locked table: staff let a waiting phone in from the table’s detail @smoke', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const table = await newTable('W');
    const host = await phone(browser);
    const waiting = await phone(browser);
    const all = [host, waiting];
    try {
      await joinTable(host.page, table, pick(PEOPLE.rami));
      const own = await openTableSheet(host.page, 'table');
      const lock = own.getByTestId('lock-switch');
      await lock.click();
      await expect(lock).toHaveAttribute('aria-checked', 'true');
      await closeTableSheet(host.page);

      // Nour waits; the waiter opens the table's detail and lets her in (ADR-059).
      await openTable(waiting.page, table.qrToken);
      await askToJoin(waiting.page, table.label, pick(PEOPLE.nour));
      await expect(waiting.page.getByTestId('join-sheet')).toHaveAttribute('data-phase', 'waiting');
      await openFloor(page);
      await page
        .getByTestId('floor-table-link')
        .filter({ has: page.locator(`[data-testid="floor-table"][data-table="${table.label}"]`) })
        .click();
      await expect(page.getByTestId('table-detail')).toHaveAttribute('data-live', 'live');
      const nour = page.locator(
        `[data-testid="detail-person"][data-person="${pick(PEOPLE.nour)}"]`,
      );
      await expect(nour).toContainText(text('floor.detail.column.waiting'), {
        timeout: LIVE_WITHIN_MS,
      });
      await nour.getByTestId('let-in-person').click();
      await expect(waiting.page.getByTestId('table-pill')).toHaveAttribute('data-join', 'in', {
        timeout: LIVE_WITHIN_MS,
      });
      await expect(nour.getByTestId('let-in-person')).toHaveCount(0, { timeout: LIVE_WITHIN_MS });
      await expect(host.page.getByTestId('table-pill')).toHaveAttribute('data-count', '2', {
        timeout: LIVE_WITHIN_MS,
      });
      // The host's own prompt for her is gone too.
      await expect(host.page.getByTestId('join-request')).toHaveCount(0);
      for (const each of all) expect(each.errors).toEqual([]);
    } finally {
      for (const each of all) await each.context.close();
    }
  });

  test('7. a phone that lost its connection catches up with the table when it is back', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const table = await newTable('R');
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const a = await phone(browser);
    const b = await phone(browser);
    const c = await phone(browser, { offline: true });
    const all = [a, b, c];
    try {
      await joinTable(a.page, table, rami);
      await joinTable(b.page, table, nour);
      await joinTable(c.page, table, pick(PEOPLE.lina));
      await addDish(a.page, HUMMUS);
      await expectTables(all, [line(HUMMUS, 'draft')]);

      // Lina's phone loses the network; her live connection drops.
      await c.context.setOffline(true);
      await expect(c.page.getByTestId('joined-table')).not.toHaveAttribute('data-live', 'live', {
        timeout: 60_000,
      });

      // Meanwhile: Nour adds falafel and shares it with Rami, Rami adds ayran and gets ready,
      // Rami takes the hummus off.
      await addDish(b.page, FALAFEL);
      await shareWith(b.page, FALAFEL, [rami]);
      await addDish(a.page, AYRAN);
      await getReady(a.page);
      await draftLine(a.page, HUMMUS)
        .getByRole('button', {
          name: dinerText('table.drafts.removeLabel', { name: pick(HUMMUS) }),
        })
        .click();
      await expect(draftLine(a.page, HUMMUS)).toHaveCount(0);
      await expectTables([a, b], [line(FALAFEL, 'draft'), line(AYRAN, 'draft')]);

      // Back online: the phone reconnects and shows the table as the others do.
      await c.context.setOffline(false);
      await expect(c.page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live', {
        timeout: 60_000,
      });
      await expectTables(all, [line(FALAFEL, 'draft'), line(AYRAN, 'draft')]);
      const readiness = async (each: Phone) => {
        await openTableSheet(each.page, 'table');
        return (
          await each.page
            .getByTestId('table-sheet')
            .getByTestId('person-group')
            .evaluateAll((groups) =>
              groups.map((group) => `${group.dataset.personId ?? ''}:${group.dataset.ready ?? ''}`),
            )
        ).sort();
      };
      expect(await readiness(c)).toEqual(await readiness(a));
      await openTableSheet(c.page, 'mine');
      await expect(c.page.getByTestId('shared-with-me')).toBeHidden();
      for (const each of all) expect(each.errors).toEqual([]);
    } finally {
      for (const each of all) await each.context.close();
    }
  });

  test('8. an add and a send that reach the API twice with the same key have one effect @smoke', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const table = await newTable('I');
    const a = await phone(browser);
    const b = await phone(browser);
    const all = [a, b];
    try {
      await joinTable(a.page, table, pick(PEOPLE.rami));
      await joinTable(b.page, table, pick(PEOPLE.nour));

      // The add: sent twice with the same key, the second answer is the first one replayed.
      const adds: { status: number; replayed: string | undefined; body: string }[] = [];
      const addRoute = '**/v1/public/sessions/*/items';
      await a.page.route(addRoute, sendTwice(adds));
      await addDish(a.page, HUMMUS);
      await a.page.unroute(addRoute);
      expect(adds.map((each) => each.status)).toEqual([201, 201]);
      expect(adds[1]?.replayed).toBe('true');
      expect(adds[1]?.body).toBe(adds[0]?.body);
      const mine = await openTableSheet(a.page, 'mine');
      await expect(mine.getByTestId('draft-line')).toHaveCount(1);
      await expect(a.page.getByTestId('table-bar-count')).toHaveText('1');
      await expectTables(all, [line(HUMMUS, 'draft')]);

      // The send: the same, and one order reaches staff.
      const sends: { status: number; replayed: string | undefined; body: string }[] = [];
      const sendRoute = '**/v1/public/sessions/*/rounds';
      await a.page.route(sendRoute, sendTwice(sends));
      await sendMine(a.page);
      await a.page.unroute(sendRoute);
      expect(sends.map((each) => each.status)).toEqual([201, 201]);
      expect(sends[1]?.replayed).toBe('true');
      expect(sends[1]?.body).toBe(sends[0]?.body);
      await expectTables(all, [line(HUMMUS, 'pending_approval')]);
      const waiting = (await floorRead()).pendingRounds.filter(
        (each) => each.tableLabel === table.label,
      );
      expect(waiting).toHaveLength(1);
      for (const each of all) expect(each.errors).toEqual([]);
    } finally {
      for (const each of all) await each.context.close();
    }
  });
});
