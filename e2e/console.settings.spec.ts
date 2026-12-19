import { type Page, type Response } from '@playwright/test';

import { expectNoHorizontalScroll, format, localeOf, signUpOwner, text } from './console-helpers';
import { expect, test } from './fixtures';

/**
 * A new owner creates their first restaurant and fills in each settings section (P2-T01.c), on
 * a 360 px phone in English (phone-console) and Arabic (phone-console-ar). Each section saves
 * on its own (ADR-047); a reload shows what was stored. Needs the API, worker, a
 * Mailpit-compatible inbox and the seeded Beit Tayta (its address is the taken one).
 */

/** Waits for the save `method` to the restaurant answers with `status`, while `act` runs. */
async function saved(
  page: Page,
  act: () => Promise<void>,
  method: 'PATCH' | 'PUT' = 'PATCH',
  status = 200,
): Promise<Response> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.request().method() === method &&
        /\/v1\/restaurants\/[^/]+(\/exchange-rate)?$/.test(new URL(candidate.url()).pathname),
    ),
    act(),
  ]);
  expect(response.status()).toBe(status);
  return response;
}

test.describe('restaurant setup @smoke', () => {
  test('create a restaurant, then fill in and save each settings section', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    // 429 only if Better Auth's sign-up limit is hit (see submitPastRateLimit).
    allowFailedRequests(429);
    const locale = localeOf();
    const ar = locale === 'ar';
    const stamp = `${locale}-${String(Date.now())}`;
    const name = ar ? `بيت ستّي ${stamp}` : `Beit E2E ${stamp}`;
    const slug = `e2e-setup-${stamp}`;

    await signUpOwner(page, `E2E ${ar ? 'مطاعم' : 'Kitchens'} ${stamp}`);

    // Create the restaurant.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      text('createRestaurant.title'),
    );
    await expectNoHorizontalScroll(page);
    const nameField = page.getByLabel(text('createRestaurant.name'), { exact: true });
    const slugField = page.getByLabel(text('createRestaurant.slug'), { exact: true });
    await nameField.fill(name);
    if (!ar) {
      // The address follows a Latin name until the owner edits it.
      await expect(slugField).toHaveValue(`beit-e2e-${stamp}`);
    }
    await slugField.fill('beit-tayta');
    await expect(
      page.getByRole('status').filter({ hasText: text('slugCheck.taken') }),
    ).toBeVisible();
    await slugField.fill(slug);
    await expect(
      page.getByRole('status').filter({ hasText: text('slugCheck.available') }),
    ).toBeVisible();
    // The whole link the owner gets, so the field never reads as a website of their own.
    const preview = (value: string) =>
      page.getByText(text('menuLink.preview').split('<')[0]?.trim() ?? '').filter({
        hasText: `/r/${value}`,
      });
    await expect(preview(slug)).toBeVisible();
    await expect(page.getByRole('radio', { name: text(`language.name.${locale}`) })).toBeChecked();
    await expectAccessible();
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();

    // Settings, where a new restaurant lands.
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(text('nav.settings'));
    await expect(
      page.getByRole('navigation', { name: text('settings.sectionsNav') }),
    ).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // Profile: a bad WhatsApp number is caught before saving, then good details save.
    const profile = page.locator('section#profile');
    const save = (section: typeof profile) =>
      section.getByRole('button', { name: text('settings.save'), exact: true });
    await expect(
      profile.getByLabel(
        format('settings.profile.name', { language: text(`contentLanguage.${locale}`) }),
      ),
    ).toHaveValue(name);
    const whatsapp = profile.getByLabel(text('settings.profile.whatsapp'), { exact: true });
    await whatsapp.fill('70 123 456');
    await save(profile).click();
    await expect(whatsapp).toHaveAttribute('aria-invalid', 'true');
    await expect(profile.getByText(text('validation.whatsappNumber.invalid_format'))).toBeVisible();
    await expect(whatsapp).toBeFocused();
    await whatsapp.fill('+961 70 123 456');
    await profile
      .getByLabel(text('settings.profile.city'), { exact: true })
      .fill(ar ? 'بيروت' : 'Beirut');
    await profile.getByLabel(text('settings.profile.phone'), { exact: true }).fill('01 234 567');
    await profile.getByLabel(text('settings.profile.instagram'), { exact: true }).fill('@beit.e2e');
    await saved(page, () => save(profile).click());
    await expect(whatsapp).not.toHaveAttribute('aria-invalid', 'true');

    // Opening hours: one row, Monday noon to 11 pm.
    const hours = page.locator('section#hours');
    await expect(hours.getByText(text('settings.hours.empty'))).toBeVisible();
    await hours.getByRole('button', { name: text('settings.hours.add') }).click();
    await expect(hours.getByLabel(text('settings.hours.open'), { exact: true })).toHaveValue(
      '12:00',
    );
    await saved(page, () => save(hours).click());

    // Languages: add French; the profile then asks for the French name too.
    const languages = page.locator('section#languages');
    await languages.getByRole('checkbox', { name: text('language.name.fr') }).click();
    await saved(page, () => save(languages).click());
    await expect(
      profile.getByLabel(format('settings.profile.name', { language: text('contentLanguage.fr') })),
    ).toBeVisible();

    // Charges: a percentage that isn't one is caught; Arabic digits and decimal comma count.
    const charges = page.locator('section#charges');
    const tax = charges.getByLabel(text('settings.charges.tax'), { exact: true });
    await tax.fill('eleven');
    await save(charges).click();
    await expect(charges.getByText(text('validation.percent.invalid_type'))).toBeVisible();
    await tax.fill(ar ? '١١' : '11');
    await charges
      .getByLabel(text('settings.charges.service'), { exact: true })
      .fill(ar ? '١٠٫٥' : '10.5');
    const chargesSaved = await saved(page, () => save(charges).click());
    expect(chargesSaved.request().postDataJSON()).toMatchObject({
      taxRateBps: 1100,
      serviceChargeBps: 1050,
    });

    // Exchange rate: reaches diners at once, and joins the history.
    const rate = page.locator('section#rate');
    await expect(rate.getByText(text('settings.rate.empty'))).toBeVisible();
    await rate
      .getByLabel(text('settings.rate.new'), { exact: true })
      .fill(ar ? '٨٩٬٥٠٠' : '89,500');
    await saved(
      page,
      () => rate.getByRole('button', { name: text('settings.rate.save') }).click(),
      'PUT',
    );
    await expect(page.getByText(text('settings.rate.saved'), { exact: true })).toBeVisible();
    await expect(rate.getByText(format('settings.rate.current', { rate: '89,500' }))).toBeVisible();
    await expect(rate.getByRole('table', { name: text('settings.rate.history') })).toContainText(
      '89,500',
    );

    // Theme: a pale main colour is allowed, with a warning that diners may miss its buttons.
    const theme = page.locator('section#theme');
    await theme.getByRole('radio', { name: text('settings.theme.presets.sumac') }).click();
    await theme.getByLabel(text('settings.theme.primary'), { exact: true }).fill('#f5f5a0');
    const warningStart = text('settings.theme.contrastSurface').split('(')[0]?.trim() ?? '';
    await expect(theme.getByText(warningStart)).toBeVisible();
    await expectAccessible();
    await saved(page, () => save(theme).click());

    // Ordering starts off for a new restaurant (ADR-066): a menu only, group ordering off. The
    // owner turns it on: diners order directly, together.
    const ordering = page.locator('section#ordering');
    const groupOrdering = ordering.getByRole('switch', {
      name: text('settings.ordering.group'),
    });
    await expect(
      ordering.getByRole('radio', { name: text('settings.ordering.modes.browse_only') }),
    ).toBeChecked();
    await expect(ordering.getByText(text('settings.ordering.modeHints.browse_only'))).toBeVisible();
    await expect(groupOrdering).not.toBeChecked();
    await ordering
      .getByRole('radio', { name: text('settings.ordering.modes.diner_direct') })
      .click();
    await groupOrdering.click();
    const orderingSave = await saved(page, () => save(ordering).click());
    expect(await orderingSave.json()).toMatchObject({
      orderingMode: 'diner_direct',
      groupOrderingEnabled: true,
    });

    // Menu layout (ADR-050): one list by default; the owner picks one category at a time, and the
    // hint under the choice follows it.
    const layout = page.locator('section#layout');
    await expect(
      layout.getByRole('radio', { name: text('settings.layout.layouts.list') }),
    ).toBeChecked();
    await expect(layout.getByText(text('settings.layout.hints.list'))).toBeVisible();
    await layout.getByRole('radio', { name: text('settings.layout.layouts.category') }).click();
    await expect(layout.getByText(text('settings.layout.hints.category'))).toBeVisible();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    const layoutSave = await saved(page, () => save(layout).click());
    expect(await layoutSave.json()).toMatchObject({ menuLayout: 'category' });

    // The menu link changes once, after a warning, and then stays.
    const newSlug = `${slug}-new`;
    const address = profile.getByLabel(text('settings.profile.slug'), { exact: true });
    await address.fill(newSlug);
    await expect(preview(newSlug)).toBeVisible();
    await save(profile).click();
    const dialog = page.getByRole('alertdialog', {
      name: text('settings.profile.slugConfirm.title'),
    });
    await expect(dialog).toContainText(`/r/${slug}`);
    await expect(
      dialog.getByRole('button', { name: text('settings.profile.slugConfirm.cancel') }),
    ).toBeFocused();
    await saved(page, () =>
      dialog.getByRole('button', { name: text('settings.profile.slugConfirm.confirm') }).click(),
    );
    await expect(address).toHaveAttribute('readonly', '');
    await expect(profile.getByText(text('settings.profile.slugLocked'))).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Everything above was stored.
    await page.reload();
    await expect(address).toHaveValue(newSlug);
    await expect(address).toHaveAttribute('readonly', '');
    // Stored in the international form that WhatsApp links use.
    await expect(whatsapp).toHaveValue('+96170123456');
    await expect(hours.getByLabel(text('settings.hours.close'), { exact: true })).toHaveValue(
      '23:00',
    );
    await expect(languages.getByRole('checkbox', { name: text('language.name.fr') })).toBeChecked();
    await expect(tax).toHaveValue('11');
    await expect(charges.getByLabel(text('settings.charges.service'), { exact: true })).toHaveValue(
      '10.5',
    );
    await expect(rate.getByText(format('settings.rate.current', { rate: '89,500' }))).toBeVisible();
    await expect(
      theme.getByRole('radio', { name: text('settings.theme.presets.sumac') }),
    ).toBeChecked();
    await expect(theme.getByLabel(text('settings.theme.primary'), { exact: true })).toHaveValue(
      '#f5f5a0',
    );
    await expect(
      ordering.getByRole('radio', { name: text('settings.ordering.modes.diner_direct') }),
    ).toBeChecked();
    await expect(groupOrdering).toBeChecked();
    await expect(
      layout.getByRole('radio', { name: text('settings.layout.layouts.category') }),
    ).toBeChecked();
  });
});
