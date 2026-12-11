import { readFile } from 'node:fs/promises';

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
 * Tables and QR codes (P2-T10.b, ADR-043) on a 360 px phone, in English (phone-console) and
 * Arabic (phone-console-ar). A new owner adds an area and two tables (a label already taken is
 * refused at its field), gives a table a new code after the warning, prints the tents as a PDF
 * on A4 and deletes a table.
 */

const AREA = { en: 'Terrace', ar: 'التراس' } as const;
const languageLabel = (key: string, language: 'en' | 'ar') =>
  format(key, { language: text(`contentLanguage.${language}`) });
const tableName = (label: string) => format('tables.tableName', { label });

function answered(page: Page, method: string, path: RegExp) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method && path.test(new URL(response.url()).pathname),
  );
}

async function tableAction(page: Page, label: string, action: string) {
  await page
    .getByRole('button', {
      name: format('tables.actions', { name: tableName(label) }),
      exact: true,
    })
    .click();
  await page.getByRole('menuitem', { name: text(action), exact: true }).click();
}

test.describe('tables and QR codes @smoke', () => {
  test('add an area and tables, give one a new code, print the tents and delete one', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    // 429 from signing up past the limit; 409 from the label that is already taken.
    allowFailedRequests(429, 409);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(page, `E2E Tables ${stamp}`);
    await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`Tables ${stamp}`);
    await page.getByLabel(text('createRestaurant.slug'), { exact: true }).fill(`e2e-tab-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    await page.goto(page.url().replace(/\/settings$/, '/tables'));

    // A new restaurant has no tables, so there is nothing to print yet.
    await expect(page.getByRole('heading', { name: text('nav.tables'), level: 1 })).toBeVisible();
    await expect(page.getByText(text('tables.empty'), { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: text('tables.printQr'), exact: true }),
    ).toBeDisabled();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // An area.
    const area = AREA[locale];
    await page.getByRole('button', { name: text('tables.addArea'), exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel(languageLabel('tables.area.name', 'en'), { exact: true }).fill(AREA.en);
    await dialog.getByLabel(languageLabel('tables.area.name', 'ar'), { exact: true }).fill(AREA.ar);
    let done = answered(page, 'POST', /\/areas$/);
    await dialog.getByRole('button', { name: text('tables.area.create'), exact: true }).click();
    expect((await done).status()).toBe(201);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: area, level: 2 })).toBeVisible();

    // A table in that area, with Arabic-Indic seats where the owner types them.
    await page.getByRole('button', { name: format('tables.addTableTo', { name: area }) }).click();
    let sheet = page.getByRole('dialog');
    await field(page, text('tables.sheet.label')).fill('T1');
    await field(page, text('tables.sheet.seats')).fill(locale === 'ar' ? '٤' : '4');
    await expectAccessible();
    done = answered(page, 'POST', /\/tables$/);
    await sheet.getByRole('button', { name: text('tables.sheet.create'), exact: true }).click();
    expect((await done).status()).toBe(201);
    await expect(sheet).toBeHidden();
    const cards = page.getByTestId('table-card');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('T1');
    await expect(
      cards.first().getByRole('img', { name: format('tables.qrLabel', { name: tableName('T1') }) }),
    ).toBeVisible();

    // A second table: the label already taken is refused at its field.
    await page.getByRole('button', { name: format('tables.addTableTo', { name: area }) }).click();
    sheet = page.getByRole('dialog');
    await field(page, text('tables.sheet.label')).fill('T1');
    done = answered(page, 'POST', /\/tables$/);
    await sheet.getByRole('button', { name: text('tables.sheet.create'), exact: true }).click();
    expect((await done).status()).toBe(409);
    await expect(
      sheet.getByText(text('validation.tableLabel.taken'), { exact: true }),
    ).toBeVisible();
    await field(page, text('tables.sheet.label')).fill('T2');
    done = answered(page, 'POST', /\/tables$/);
    await sheet.getByRole('button', { name: text('tables.sheet.create'), exact: true }).click();
    expect((await done).status()).toBe(201);
    await expect(sheet).toBeHidden();
    await expect(cards).toHaveCount(2);
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // A new code for T1, after the warning that the old one stops working.
    await tableAction(page, 'T1', 'tables.regenerateItem');
    dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(text('tables.regenerate.warning'));
    await expectAccessible();
    done = answered(page, 'POST', /\/regenerate-qr$/);
    await dialog
      .getByRole('button', { name: text('tables.regenerate.confirm'), exact: true })
      .click();
    expect((await done).status()).toBe(200);
    await expect(dialog).toBeHidden();

    // Print both tents, four to an A4 page: one page, previewed, saved as a PDF.
    await page.getByRole('button', { name: text('tables.printQr'), exact: true }).click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('checkbox')).toHaveCount(2);
    await expect(dialog.getByTestId('print-preview')).toBeVisible();
    await dialog.getByRole('radio', { name: text('tables.print.layouts.a4x4') }).click();
    await expect(dialog).toContainText(text('tables.print.layoutHints.a4x4'));
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    const pdf = answered(page, 'GET', /\/tables\/qr\.pdf$/);
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: text('tables.print.download'), exact: true }).click();
    const response = await pdf;
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/pdf');
    expect(new URL(response.url()).searchParams.get('layout')).toBe('a4x4');
    expect(new URL(response.url()).searchParams.get('tableIds')?.split(',')).toHaveLength(2);
    const file = await download;
    expect(file.suggestedFilename()).toBe('tables-qr-a4x4.pdf');
    const bytes = await readFile(await file.path());
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    await dialog
      .getByRole('button', { name: text('tables.print.close'), exact: true })
      .first()
      .click();
    await expect(dialog).toBeHidden();

    // Delete T2.
    await tableAction(page, 'T2', 'tables.delete');
    dialog = page.getByRole('alertdialog');
    done = answered(page, 'DELETE', /\/tables\/[0-9a-f-]{36}$/);
    await dialog
      .getByRole('button', { name: text('tables.deleteTable.confirm'), exact: true })
      .click();
    expect((await done).status()).toBe(204);
    await expect(dialog).toBeHidden();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('T1');
  });
});
