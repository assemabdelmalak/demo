import { readFileSync } from 'node:fs';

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
