import { readFileSync } from 'node:fs';

import { type Page } from '@playwright/test';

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
