import { randomUUID } from 'node:crypto';

import { API_URL, expectNoHorizontalScroll, localeOf, signUpOwner, text } from './console-helpers';
import { expect, test } from './fixtures';
import { joinTable, phone, sessionOf } from './phone-helpers';

/**
 * **Reports → Daily** (P5-T05.b, ADR-074), in English (tablet-console) and Arabic
 * (tablet-console-ar), at tablet and phone width. A new owner's restaurant of its own, so no other
 * test's tables are in its day: hummus $10.00, falafel $5.00, 10 % service.
 *
 * - Before any table closes the day is quiet.
 * - Rami's table has two hummus and a falafel that staff void, 10 % off, and pays $25 in cash for
 *   $19.80 and a 20 cent tip, after a card payment that is voided. Nour's table has a hummus, pays
 *   $5.00 of $11.00 by card, and the owner closes it anyway.
 * - The page shows the figures the API gives, each checked by hand here too.
 * - The day before is quiet; the date field opens any earlier day; a day that is none shows today.
 * - **Download CSV** saves the day's file, which names nobody.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Report Kitchen', ar: 'مطبخ التقرير' } as const;
const PEOPLE = { rami: { en: 'Rami', ar: 'رامي' }, nour: { en: 'Nour', ar: 'نور' } } as const;

const pick = (value: { en: string; ar: string }) => value[localeOf()];
/** Cents as every screen shows them. */
const dollars = (minor: number) => `$${(minor / 100).toFixed(2)}`;

interface Report {
  date: string;
  tables: number;
  covers: number;
  averagePeople: number;
  dishesSold: number;
  voidedDishes: number;
  voidedPayments: number;
  money: {
    itemsMinor: number;
    discountMinor: number;
    serviceMinor: number;
    totalMinor: number;
    paidMinor: number;
    unsettledMinor: number;
    tipMinor: number;
    voidedDishesMinor: number;
    voidedPaymentsMinor: number;
  }[];
  cash: { currency: string; receivedMinor: number; changeMinor: number; keptMinor: number }[];
}

interface Bill {
  people: { participantId: string; dueMinor: number }[];
  staff: { payments: { id: string }[] };
}

/** Temporary: printed in the job's log by "Print new visual references", to look at the screens. */
async function look(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `test-results/new-references/e2e/look/${localeOf()}-${name}.png`,
    fullPage: true,
    scale: 'css',
  });
}

test.describe('the daily report @smoke', () => {
  test('the day’s figures, another day and the file', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const stamp = `${localeOf()}-${String(Date.now())}`;
    let base = '';
    let path = '';

    const api = async <T>(method: 'get' | 'post' | 'patch', to: string, data?: unknown) => {
      const response = await page.request[method](`${API_URL}${to}`, {
        headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
        ...(data === undefined ? {} : { data }),
      });
      expect(response.ok(), `${method} ${to}: ${await response.text()}`).toBe(true);
      return (await response.json()) as T;
    };

    const dishes = { hummus: '', falafel: '' };
    const qrTokens = { rami: '', nour: '' };
    await test.step('a new owner with two dishes and two tables: a quiet day', async () => {
      await signUpOwner(page, `E2E Report ${stamp}`);
      const { id: rid } = await api<{ id: string }>('post', '/v1/restaurants', {
        name: NAME,
        slug: `e2e-report-${stamp}`,
      });
      base = `/v1/restaurants/${rid}`;
      path = `/r/${rid}/reports`;
      await api('patch', base, { defaultLocale: 'en', enabledLocales: ['en', 'ar'] });
      await api('patch', base, {
        orderingMode: 'diner_direct',
        groupOrderingEnabled: true,
        lockNewJoinersDefault: false,
      });
      await api('patch', base, { serviceChargeBps: 1_000 });
      const { id: categoryId } = await api<{ id: string }>('post', `${base}/categories`, {
        name: { en: 'Starters', ar: 'مقبلات' },
      });
      const dish = async (en: string, ar: string, basePriceMinor: number) =>
        (
          await api<{ id: string }>('post', `${base}/items`, {
            categoryId,
            name: { en, ar },
            basePriceMinor,
          })
        ).id;
      dishes.hummus = await dish('Hummus', 'حمص', 1_000);
      dishes.falafel = await dish('Falafel', 'فلافل', 500);
      await api('post', `${base}/menu/publish`, {});
      const table = async (label: string) =>
        (await api<{ qrToken: string }>('post', `${base}/tables`, { label })).qrToken;
      qrTokens.rami = await table('41');
      qrTokens.nour = await table('42');

      await page.goto(`/r/${rid}/menu`);
      await page
        .getByRole('navigation', { name: text('shell.navLabel') })
        .getByRole('link', { name: text('nav.reports'), exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(text('reports.title'));
      await expect(page.getByTestId('report-quiet')).toHaveText(text('reports.quiet'));
      await expect(page.getByTestId('report-so-far')).toHaveText(text('reports.soFar'));
      await expect(page.getByTestId('report-counts')).toHaveCount(0);
      await expect(page.getByTestId('report-after')).toHaveCount(0);
      await expectAccessible();
    });

    const ramiPhone = await phone(browser);
    const nourPhone = await phone(browser);
    try {
      await test.step('two tables eat, pay and close', async () => {
        await joinTable(ramiPhone.page, qrTokens.rami, '41', pick(PEOPLE.rami));
        await joinTable(nourPhone.page, qrTokens.nour, '42', pick(PEOPLE.nour));
        const ramis = `${base}/sessions/${await sessionOf(ramiPhone.page, qrTokens.rami)}`;
        const nours = `${base}/sessions/${await sessionOf(nourPhone.page, qrTokens.nour)}`;
        const order = async (session: string, menuItemId: string, quantity: number) => {
          const { participants } = await api<{ participants: { id: string }[] }>('get', session);
          return api<{ item: { id: string } }>('post', `${session}/items`, {
            participantId: participants[0]?.id,
            menuItemId,
            quantity,
          });
        };
        const due = async (session: string) => {
          const [person] = (await api<Bill>('get', `${session}/bill`)).people;
          return { participantId: person?.participantId, amountMinor: person?.dueMinor };
        };

        await order(ramis, dishes.hummus, 2);
        const { item } = await order(ramis, dishes.falafel, 1);
        await api('post', `${base}/session-items/${item.id}/void`, { reason: 'Too late' });
        await api('post', `${ramis}/discounts`, {
          scope: 'bill',
          type: 'percent',
          value: 1_000,
          reason: 'A regular',
        });
        const owed = await due(ramis);
        expect(owed.amountMinor).toBe(1_980);
        const { staff } = await api<Bill>('post', `${ramis}/payments`, {
          method: 'card',
          allocations: [owed],
        });
        await api('post', `${base}/payments/${staff.payments[0]?.id ?? ''}/void`, {
          reason: 'The card was refused',
        });
        await api('post', `${ramis}/payments`, {
          method: 'cash',
          allocations: [owed],
          tipMinor: 20,
          tendered: [{ currency: 'USD', amount: 2_500 }],
          changeGiven: [{ currency: 'USD', amount: 500 }],
        });
        await api('post', `${ramis}/close`, {});

        await order(nours, dishes.hummus, 1);
        await api('post', `${nours}/payments`, {
          method: 'card',
          allocations: [{ ...(await due(nours)), amountMinor: 500 }],
        });
        await api('post', `${nours}/close`, { force: true, reason: 'They left' });
      });
      expect([...ramiPhone.errors, ...nourPhone.errors]).toEqual([]);
    } finally {
      await ramiPhone.context.close();
      await nourPhone.context.close();
    }

    const figure = (name: string) =>
      page.locator(`[data-figure="${name}"]`).getByTestId('figure-value');
    let today = '';

    await test.step('the page shows the API’s figures, at tablet and phone width', async () => {
      const report = await api<Report>('get', `${base}/reports/daily`);
      const [money] = report.money;
      const [drawer] = report.cash;
      if (!money || !drawer) throw new Error('a report without money');
      today = report.date;
      // By hand: $30.00 less $2.00, 10 % service; $19.80 and $5.00 paid, $6.00 left.
      expect(report).toMatchObject({ tables: 2, covers: 2, averagePeople: 1, dishesSold: 3 });
      expect(money).toMatchObject({ totalMinor: 3_080, paidMinor: 2_480, unsettledMinor: 600 });

      await page.reload();
      await expect(page.getByTestId('daily-report')).toHaveAttribute('data-date', today);
      await expect(figure('tables')).toHaveText(String(report.tables));
      await expect(figure('covers')).toHaveText(String(report.covers));
      await expect(figure('average')).toHaveText(String(report.averagePeople));
      await expect(figure('dishes')).toHaveText(String(report.dishesSold));
      await expect(figure('total')).toHaveText(dollars(money.totalMinor));
      await expect(figure('paid')).toHaveText(dollars(money.paidMinor));
      await expect(figure('unsettled')).toHaveText(dollars(money.unsettledMinor));
      await expect(figure('tips')).toHaveText(dollars(money.tipMinor));

      const sales = page.getByTestId('report-sales');
      const row = (name: string) => sales.locator(`[data-row="${name}"]`);
      await expect(row('items')).toContainText(dollars(money.itemsMinor));
      await expect(row('discount')).toContainText(`-${dollars(money.discountMinor)}`);
      await expect(row('service')).toContainText(dollars(money.serviceMinor));
      await expect(row('total')).toContainText(dollars(money.totalMinor));
      // No tax is added on top of this restaurant's prices.
      await expect(row('addedTax')).toHaveCount(0);

      const methods = page.getByTestId('report-methods');
      await expect(methods.locator('[data-row="cash"]')).toContainText(
        text('floor.bill.method.cash'),
      );
      await expect(methods.locator('[data-row="cash"]')).toContainText('$19.80');
      await expect(methods.locator('[data-row="card"]')).toContainText('$5.00');
      await expect(methods.locator('[data-row="total"]')).toContainText(dollars(money.paidMinor));

      const cash = page.getByTestId('report-cash').locator('[data-currency]');
      await expect(cash).toHaveCount(1);
      for (const minor of [drawer.receivedMinor, drawer.changeMinor, drawer.keptMinor]) {
        await expect(cash).toContainText(dollars(minor));
      }
      const voided = page.getByTestId('report-voided');
      await expect(voided.locator('[data-voided="dishes"]')).toContainText(
        dollars(money.voidedDishesMinor),
      );
      await expect(voided.locator('[data-voided="payments"]')).toContainText(
        dollars(money.voidedPaymentsMinor),
      );
      await expect(page.locator('html')).toHaveAttribute(
        'dir',
        localeOf() === 'ar' ? 'rtl' : 'ltr',
      );
      await expectNoHorizontalScroll(page);
      await expectAccessible();
      await look(page, '1-tablet');

      await page.setViewportSize({ width: 360, height: 780 });
      await expect(figure('total')).toHaveText(dollars(money.totalMinor));
      await expectNoHorizontalScroll(page);
      await expectAccessible();
      await look(page, '2-phone');
    });

    await test.step('Download CSV saves the day’s file, which names nobody', async () => {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('report-csv').click(),
      ]);
      expect(download.suggestedFilename()).toBe(`daily-report-${today}.csv`);
      const file = await page.request.get(
        (await page.getByTestId('report-csv').getAttribute('href')) ?? '',
      );
      expect(file.headers()['content-type']).toContain('text/csv');
      const csv = await file.text();
      expect(csv).toContain('total_minor,3080,USD');
      expect(csv).toContain(`date,${today}`);
      expect(csv).not.toContain(pick(PEOPLE.rami));
      expect(csv).not.toContain(pick(PEOPLE.nour));
    });

    await test.step('another day: the one before, one typed, and one that is none', async () => {
      const shown = page.getByTestId('daily-report');
      await page.getByTestId('report-before').click();
      await expect(page).toHaveURL(/\/reports\?date=\d{4}-\d{2}-\d{2}$/);
      await expect(page.getByTestId('report-quiet')).toBeVisible();
      await expect(page.getByTestId('report-so-far')).toHaveCount(0);
      await expect(shown).not.toHaveAttribute('data-date', today);
      await page.getByTestId('report-after').click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(shown).toHaveAttribute('data-date', today);
      await expect(figure('total')).toHaveText('$30.80');

      await page.getByTestId('report-date').fill('2026-01-31');
      await page.getByTestId('report-show').click();
      await expect(page).toHaveURL(/\/reports\?date=2026-01-31$/);
      await expect(shown).toHaveAttribute('data-date', '2026-01-31');
      await expect(page.getByTestId('report-date')).toHaveValue('2026-01-31');
      await expect(page.getByTestId('report-csv')).toHaveAttribute(
        'href',
        /daily\.csv\?date=2026-01-31$/,
      );
      await expectNoHorizontalScroll(page);
      await look(page, '3-quiet');

      await page.goto(`${path}?date=2099-02-30`);
      await expect(shown).toHaveAttribute('data-date', today);
    });
  });
});
