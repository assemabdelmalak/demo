import { type Browser, type Page, type TestInfo } from '@playwright/test';

import {
  expectNoHorizontalScroll,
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
import { expect, test } from './fixtures';

/**
 * The team page and the shared tablet (P2-T11.b, ADR-044, ADR-026) on a 360 px phone, in English
 * (phone-console) and Arabic (phone-console-ar). An owner invites a staff member on the Team
 * screen; the invitee opens the link from the mail catcher in their own browser, signs up and
 * lands on the staff view. The owner then gives them a PIN, registers this browser as a shared
 * tablet and opens the switch page: a wrong PIN is refused with a message, the right one (typed
 * on the keyboard, in Arabic digits on the Arabic run) opens the staff view as the new member,
 * whose live connection then opens through the console's own address (P4-T03.b).
 */

const STAFF_NAME = { en: 'Karim Saade', ar: 'كريم صعب' } as const;
const PIN = '4827';
const WRONG_PIN = '5931';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toArabicDigits = (value: string) =>
  value.replace(/\d/g, (digit) => ARABIC_DIGITS[Number(digit)] ?? digit);

/** A second browser for the invitee, with the same phone, language and console address. */
async function inviteeBrowser(browser: Browser, info: TestInfo): Promise<Page> {
  const { baseURL, locale, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
    info.project.use;
  const storageState = info.project.use.storageState;
  const context = await browser.newContext({
    baseURL,
    locale,
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
    ...(storageState ? { storageState } : {}),
  });
  return context.newPage();
}

async function memberAction(page: Page, name: string, action: string) {
  await page
    .getByRole('button', { name: format('team.members.actions', { name }), exact: true })
    .click();
  await page.getByRole('menuitem', { name: text(action), exact: true }).click();
}

test.describe('team and shared tablets @smoke', () => {
  test('invite a staff member, give them a PIN and switch them in on a tablet', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }, info) => {
    test.setTimeout(240_000);
    // 429 from signing up past the limit; 403 from the wrong PIN.
    allowFailedRequests(429, 403);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    const staffName = STAFF_NAME[locale];

    await signUpOwner(page, `E2E Team ${stamp}`);
    await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`Team ${stamp}`);
    await page.getByLabel(text('createRestaurant.slug'), { exact: true }).fill(`e2e-team-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
    const teamUrl = page.url().replace(/\/settings$/, '/team');
    const restaurantId = /\/r\/([0-9a-f-]{36})\//.exec(teamUrl)?.[1] ?? '';
    await page.goto(teamUrl);
    await expect(page.getByRole('heading', { level: 1, name: text('nav.team') })).toBeVisible();

    // The owner is the only member, marked as themselves, with nothing to do to their own row.
    const members = page.getByTestId('team-member');
    await expect(members).toHaveCount(1);
    await expect(members.first()).toContainText(text('team.members.you'));
    await expect(members.first().getByRole('button')).toHaveCount(0);
    await expect(page.getByText(text('team.invitations.empty'))).toBeVisible();
    await expect(page.getByText(text('team.devices.empty'))).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectAccessible();

    await test.step('invite someone on the screen; they sign up from the email', async () => {
      const invitee = uniqueEmail(`${locale}-staff`);
      await page.getByRole('button', { name: text('team.members.invite'), exact: true }).click();
      const dialog = page.getByRole('dialog', { name: text('team.invite.title') });
      // The owner may invite every role, so the hint names managers too.
      await expect(dialog).toContainText(text('team.invite.roleHintAll'));
      await field(page, text('team.invite.email')).fill('not-an-email');
      await dialog.getByRole('button', { name: text('team.invite.submit') }).click();
      await expect(field(page, text('team.invite.email'))).toHaveAccessibleDescription(
        text('validation.email.invalid_format'),
      );
      await field(page, text('team.invite.email')).fill(invitee);
      // The role by keyboard: open the list, move down to Kitchen and choose it.
      const role = dialog.getByRole('combobox', { name: text('team.invite.role') });
      await role.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('option', { name: text('roleBadge.staff') })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: text('roleBadge.kitchen') })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(role).toHaveText(text('roleBadge.kitchen'));
      // Then back to Staff with a tap.
      await role.click();
      await page.getByRole('option', { name: text('roleBadge.staff') }).click();
      await expect(role).toHaveText(text('roleBadge.staff'));
      await expectAccessible();
      await dialog.getByRole('button', { name: text('team.invite.submit') }).click();
      await expect(dialog).toBeHidden();
      const invitation = page.getByTestId('team-invitation');
      await expect(invitation).toHaveCount(1);
      await expect(invitation).toContainText(invitee);
      await expect(invitation).toContainText(text('roleBadge.staff'));

      const mail = await latestMail(page, invitee, (body) => body.includes('/accept-invitation/'));
      const link = /\/accept-invitation\/[0-9a-f-]{36}/.exec(mail)?.[0];
      expect(link).toBeDefined();

      const other = await inviteeBrowser(browser, info);
      try {
        await other.goto(link ?? '');
        await other.getByRole('link', { name: text('auth.invitation.signUp') }).click();
        await expect(other).toHaveURL(/\/sign-up\?/);
        await field(other, text('auth.common.name')).fill(staffName);
        await field(other, text('auth.common.email')).fill(invitee);
        await field(other, text('auth.common.password')).fill(PASSWORD);
        await submitPastRateLimit(other, text('auth.signUp.submit'));
        await expect(other).toHaveURL(/\/verify-email\?/);
        await field(other, text('auth.common.code')).fill(await latestCode(other, invitee));
        await submitPastRateLimit(other, text('auth.verifyEmail.submit'));
        await expect(other).toHaveURL(/\/accept-invitation\//);
        await other.getByRole('button', { name: text('auth.invitation.accept') }).click();
        await expect(other).toHaveURL(/\/floor$/);
      } finally {
        await other.context().close();
      }

      // Back on the owner's screen: the invitation became a member, with no PIN yet.
      await page.reload();
      await expect(members).toHaveCount(2);
      const staff = members.filter({ hasText: invitee });
      await expect(staff).toContainText(text('roleBadge.staff'));
      await expect(staff).toContainText(text('team.members.pin.none'));
      await expect(page.getByTestId('team-invitation')).toHaveCount(0);
    });

    await test.step('a PIN that is easy to guess is refused; a good one is saved', async () => {
      await memberAction(page, staffName, 'team.members.setPin');
      const dialog = page.getByRole('dialog', {
        name: format('team.pin.setTitle', { name: staffName }),
      });
      const pin = field(page, text('team.pin.label'));
      await pin.fill('1234');
      await dialog.getByRole('button', { name: text('team.pin.save') }).click();
      await expect(pin).toHaveAttribute('aria-invalid', 'true');
      await expect(pin).toHaveAccessibleDescription(
        new RegExp(text('validation.pin.custom').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      );
      await pin.fill(locale === 'ar' ? toArabicDigits(PIN) : PIN);
      await expectAccessible();
      await dialog.getByRole('button', { name: text('team.pin.save') }).click();
      await expect(dialog).toBeHidden();
      await expect(members.filter({ hasText: staffName })).toContainText(
        text('team.members.pin.set'),
      );
    });

    await test.step('register this browser as a tablet and switch the staff member in', async () => {
      const tabletName = locale === 'ar' ? 'جهاز البار' : 'Bar tablet';
      await page
        .getByRole('button', { name: text('team.devices.registerThis'), exact: true })
        .click();
      const dialog = page.getByRole('dialog', { name: text('team.devices.registerTitle') });
      await field(page, text('team.devices.name')).fill(tabletName);
      await dialog.getByRole('button', { name: text('team.devices.register') }).click();
      await expect(dialog).toBeHidden();
      const device = page.getByTestId('team-device');
      await expect(device).toHaveCount(1);
      await expect(device).toContainText(tabletName);
      await expect(device).toContainText(text('team.devices.thisBrowser'));
      await expectNoHorizontalScroll(page);
      await expectAccessible();

      await page.getByRole('link', { name: text('team.devices.openSwitch') }).click();
      await expect(page).toHaveURL(/\/switch$/);
      await expect(
        page.getByText(format('switch.whoIs', { device: tabletName }), { exact: true }),
      ).toBeVisible();
      const choices = page.getByTestId('switch-member');
      await expect(choices).toHaveCount(1);
      await expect(choices).toContainText(staffName);
      await expectNoHorizontalScroll(page);
      await expectAccessible();

      // By keyboard: choose the name, type the PIN, press Enter.
      await choices.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByText(format('switch.hello', { name: staffName }))).toBeVisible();
      const pin = field(page, text('switch.pin'));
      await expect(pin).toBeFocused();
      await page.keyboard.type(WRONG_PIN);
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-slot=alert]')).toHaveText(text('switch.wrongPin'));
      await expect(pin).toHaveValue('');
      await expect(pin).toBeFocused();
      await expectAccessible();

      await page.keyboard.type(locale === 'ar' ? toArabicDigits(PIN) : PIN);
      await expect(pin).toHaveValue(PIN);
      const switched = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          /\/v1\/staff-devices\/[0-9a-f-]{36}\/switch$/.test(new URL(response.url()).pathname),
      );
      await page.keyboard.press('Enter');
      const answer = await switched;
      expect(answer.status()).toBe(200);
      // The switch went through the console's own address (P2-T11.c), which keeps the device
      // cookie on the console's host, where every page request carries it.
      expect(new URL(answer.url()).origin).toBe(new URL(page.url()).origin);
      await expect(page).toHaveURL(/\/floor$/);

      // The tablet's live connection goes through the console's own address (P4-T03.b, ADR-060):
      // Socket.IO's long-polling, spoken by hand, through the real Next.js route to `/staff`.
      const live = await page.evaluate(async (rid) => {
        const path = (sid?: string) =>
          `/socket.io/?EIO=4&transport=polling${sid ? `&sid=${sid}` : ''}&t=${String(Date.now())}`;
        const opened = await fetch(path());
        const open = await opened.text();
        const { sid } = JSON.parse(open.slice(1)) as { sid: string };
        const sent = await fetch(path(sid), {
          method: 'POST',
          body: `40/staff,${JSON.stringify({ restaurantId: rid })}`,
        });
        const answer = await (await fetch(path(sid))).text();
        return { opened: opened.status, open: open[0], sent: sent.status, answer };
      }, restaurantId);
      expect(live).toMatchObject({ opened: 200, open: '0', sent: 200 });
      // `40/staff,{"sid":…}` is a connection accepted; a refusal would be `44/staff,{…}`.
      expect(live.answer).toMatch(/^40\/staff,\{"sid":"[\w-]+"\}/);

      const deviceCookie = (await page.context().cookies(page.url())).find((cookie) =>
        /^(?:__Host-)?radd_device$/.test(cookie.name),
      );
      expect(deviceCookie).toMatchObject({ path: '/', httpOnly: true });
      // The staff view belongs to the member who switched in, with a way back to the tablet.
      await page.getByRole('button', { name: text('shell.account') }).click();
      await expect(page.getByRole('menu')).toContainText(staffName);
      await page.getByRole('menuitem', { name: text('shell.switchPerson') }).click();
      await expect(page).toHaveURL(/\/switch$/);
      await expect(page.getByTestId('switch-member')).toContainText(staffName);
    });
  });
});
