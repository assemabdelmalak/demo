import { readFileSync } from 'node:fs';

import { type APIRequestContext, expect, type Page } from '@playwright/test';

import { localeOf } from './console-helpers';

type Messages = { [key: string]: string | Messages };

/** A diner catalogue string by dotted key, with `{name}` placeholders filled in. */
export function dinerText(key: string, values: Record<string, string> = {}): string {
  const catalogue = JSON.parse(
    readFileSync(new URL(`../apps/diner/messages/${localeOf()}.json`, import.meta.url), 'utf8'),
  ) as Messages;
  let node: string | Messages | undefined = catalogue;
  for (const part of key.split('.')) node = typeof node === 'object' ? node[part] : undefined;
  if (typeof node !== 'string') throw new Error(`no diner message ${key}`);
  return node.replace(/\{(\w+)\}/g, (_whole, name: string) => values[name] ?? `{${name}}`);
}

/** One analytics event as the phone sent it (P3-T07.b, ADR-056). */
export interface SentMenuEvent {
  restaurantId: string;
  type: string;
  [field: string]: unknown;
}

/**
 * Collects the menu's analytics beacons (`POST /v1/public/events`) and the API's answers to them.
 * `send()` makes the page send what it keeps now, as when the diner leaves it (`pagehide`),
 * instead of waiting for the 10-second timer.
 */
export function watchMenuEvents(page: Page) {
  const events: SentMenuEvent[] = [];
  const answers: number[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/v1/public/events')) return;
    const raw = request.postData();
    if (raw === null) throw new Error('a menu events beacon came with no readable body');
    const body = JSON.parse(raw) as { restaurantId: string; events: { type: string }[] };
    for (const event of body.events) events.push({ ...event, restaurantId: body.restaurantId });
    void request.response().then((response) => {
      if (response) answers.push(response.status());
    });
  });
  return {
    events,
    answers,
    types: () => events.map((event) => event.type),
    send: () => page.evaluate(() => window.dispatchEvent(new Event('pagehide'))),
  };
}

/**
 * The first JavaScript a diner page downloads, compressed. P3-T08.a brought the menu's from about
 * 233 KB to about 173 KB (ADR-057). UX §10's 130 KB is below what React and Next's router need on
 * their own (about 132 KB), so this ceiling holds what was reached until the owner settles the
 * budget. A table page keeps to it too: its ordering code loads later, with `import()` (ADR-061).
 */
export const FIRST_LOAD_JS_CEILING = 180_000;

/** The compressed bytes of the scripts a page's HTML names, as the phone downloaded them. */
export async function firstLoadJsBytes(
  page: Page,
  request: APIRequestContext,
  path: string,
): Promise<number> {
  const html = await (await request.get(path)).text();
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
  if (scripts.length === 0) throw new Error(`${path} names no scripts`);
  await page.goto(path);
  await page.waitForLoadState('load');
  return page.evaluate(
    (srcs) =>
      performance
        .getEntriesByType('resource')
        .filter((entry) => srcs.some((src) => entry.name.endsWith(src ?? '')))
        .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0),
    scripts,
  );
}

/**
 * Opens the table's order (P4-T07) from the table bar at the bottom of the menu, on its **Mine**
 * or **Table** tab, and returns the sheet.
 */
export async function openTableSheet(page: Page, tab: 'mine' | 'table' = 'mine') {
  const sheet = page.getByTestId('table-sheet');
  if (!(await sheet.isVisible())) {
    await page.getByTestId('table-bar-button').click();
    await expect(sheet).toBeVisible();
  }
  // At a table where each phone orders on its own (P4-T08.c) the sheet is Mine alone, no tabs.
  if (
    tab === 'mine' &&
    (await sheet.getByTestId('mine-tab').getAttribute('data-solo')) === 'true'
  ) {
    return sheet;
  }
  const trigger = sheet.getByTestId(`tab-${tab}`);
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-selected', 'true');
  return sheet;
}

/** Closes the table's order, back to the menu. */
export async function closeTableSheet(page: Page) {
  const sheet = page.getByTestId('table-sheet');
  if (!(await sheet.isVisible())) return;
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
}
