import { readFileSync } from 'node:fs';

import { type Page } from '@playwright/test';

import { expect, test } from './fixtures';

/**
 * Shared by the console journeys: message lookup in the project's locale, fields, sign-in pacing,
 * the mail catcher, and a new owner with an organisation.
 */

const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8025';
export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:4000';
export const PASSWORD = 'a long and memorable sentence';

type Messages = { [key: string]: string | Messages };
type Locale = 'en' | 'ar';

const catalogues: Record<Locale, Messages> = {
  en: JSON.parse(
    readFileSync(new URL('../apps/console/messages/en.json', import.meta.url), 'utf8'),
  ) as Messages,
  ar: JSON.parse(
    readFileSync(new URL('../apps/console/messages/ar.json', import.meta.url), 'utf8'),
  ) as Messages,
};

export function localeOf(): Locale {
  return test.info().project.name.endsWith('-ar') ? 'ar' : 'en';
}

/** A catalogue string by dotted key; ICU placeholders are cut off, so use the text before them. */
export function text(key: string, locale = localeOf()): string {
  let node: string | Messages | undefined = catalogues[locale];
  for (const part of key.split('.')) {
    node = typeof node === 'object' ? node[part] : undefined;
  }
  if (typeof node !== 'string') throw new Error(`no message ${key} in ${locale}`);
  return node;
}

/**
 * Clicks `button` and, if Better Auth's per-IP limit answers first (3 sign-ups or sign-ins per
 * 10 s, a few code checks a minute), waits as long as the message says and clicks again. Both
 * locales run in parallel from one IP, so CI hits the limit now and then; the wait shown is
 * itself part of what is checked.
 */
export async function submitPastRateLimit(page: Page, button: string): Promise<void> {
  const start = new URL(page.url()).pathname;
  const prefix = text('errors.rateLimitedLater').split('.')[0] ?? '';
  const limited = page.getByRole('alert').filter({ hasText: prefix });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.getByRole('button', { name: button, exact: true }).click();
    const outcome = await Promise.race([
      limited.waitFor({ timeout: 5_000 }).then(() => 'limited' as const),
      page
        .waitForURL((url) => url.pathname !== start, { timeout: 5_000 })
        .then(() => 'moved' as const),
    ]).catch(() => 'stayed' as const);
    if (outcome !== 'limited') return;
    const seconds = Number(/\d+/.exec((await limited.textContent()) ?? '')?.[0] ?? 10);
    await page.waitForTimeout((seconds + 1) * 1000);
  }
}

/** The input labelled `label` (a tab panel can carry the same name as its password field). */
export function field(page: Page, label: string) {
  return page.locator('input').and(page.getByLabel(label, { exact: true }));
}

/**
 * A catalogue string with its simple `{name}` placeholders filled in (no plurals), e.g. the
 * label "Name in {language}".
 */
export function format(key: string, values: Record<string, string | number>, locale = localeOf()) {
  return text(key, locale).replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

/** As `format`, for a message whose words follow `{count, plural, …}`. */
export function formatCount(key: string, count: number, locale = localeOf()): string {
  return text(key, locale).replace(
    /\{count, plural, ((?:(?:=\d+|\w+) \{[^{}]*\} ?)+)\}/g,
    (_, forms: string) => {
      const byName = new Map(
        [...forms.matchAll(/(=\d+|\w+) \{([^{}]*)\}/g)].map(([, name, words]) => [name, words]),
      );
      const words =
        byName.get(`=${String(count)}`) ??
        byName.get(new Intl.PluralRules(locale).select(count)) ??
        byName.get('other') ??
        '';
      return words.replaceAll('#', String(count));
    },
  );
}

export function uniqueEmail(label: string): string {
  return `e2e.${label}.${String(Date.now())}.${String(Math.floor(Math.random() * 1e6))}@radd.test`;
}

interface MailSummary {
  ID: string;
  To: { Address: string }[];
}

/** The text of the newest email to `address` that `matches`, polling Mailpit's HTTP API. */
export async function latestMail(
  page: Page,
  address: string,
  matches: (text: string) => boolean,
): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = (await (
      await page.request.get(`${MAILPIT_URL}/api/v1/messages?limit=200`)
    ).json()) as { messages: MailSummary[] };
    const message = list.messages.find((item) =>
      item.To.some((to) => to.Address.toLowerCase() === address.toLowerCase()),
    );
    if (message) {
      const full = (await (
        await page.request.get(`${MAILPIT_URL}/api/v1/message/${message.ID}`)
      ).json()) as { Text: string };
      if (matches(full.Text)) return full.Text;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no matching email to ${address}`);
}

/** The 6-digit code in the newest email to `address`. */
export async function latestCode(page: Page, address: string): Promise<string> {
  const textOf = await latestMail(page, address, (body) => /^\d{6}\s*$/m.test(body));
  const code = /^(\d{6})\s*$/m.exec(textOf)?.[1];
  if (!code) throw new Error(`no code emailed to ${address}`);
  return code;
}

/** The page doesn't scroll sideways; on failure, names the elements that stick out. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const { overflow, culprits } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const outside = Array.from(document.body.querySelectorAll('*')).filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.right > width + 0.5 || box.left < -0.5);
    });
    return {
      overflow: document.documentElement.scrollWidth - width,
      culprits: outside
        .slice(-5)
        .map(
          (element) => `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}`,
        ),
    };
  });
  expect(overflow, `sticking out: ${culprits.join(' | ')}`).toBeLessThanOrEqual(0);
}

/**
 * A new owner: signs up, confirms the email with the code from the mail catcher and creates an
 * organisation, ending on "Create your restaurant". The account journey checks each step; this
 * only gets there. Call `allowFailedRequests(429)` first (see `submitPastRateLimit`).
 */
export async function signUpOwner(page: Page, organization: string): Promise<string> {
  const email = uniqueEmail(`${localeOf()}-owner`);
  await page.goto('/sign-up');
  await field(page, text('auth.common.name')).fill('Rana Haddad');
  await field(page, text('auth.common.email')).fill(email);
  await field(page, text('auth.common.password')).fill(PASSWORD);
  await submitPastRateLimit(page, text('auth.signUp.submit'));
  await expect(page).toHaveURL(/\/verify-email\?/);
  await field(page, text('auth.common.code')).fill(await latestCode(page, email));
  await submitPastRateLimit(page, text('auth.verifyEmail.submit'));
  await expect(page).toHaveURL(/\/onboarding\/organization$/);
  await field(page, text('auth.onboarding.name')).fill(organization);
  await page.getByRole('button', { name: text('auth.onboarding.submit') }).click();
  await expect(page).toHaveURL(/\/onboarding\/restaurant$/);
  return email;
}
