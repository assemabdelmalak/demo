import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { type z } from 'zod';

import { type JsonSchema } from './llm-client.js';

function refuse(path: string, why: string): never {
  throw new TypeError(`This schema cannot be an AI answer's format: ${path || 'the root'} ${why}`);
}

function children(node: JsonSchema): [string, JsonSchema][] {
  const named = (key: string) =>
    Object.entries((node[key] ?? {}) as Record<string, JsonSchema>).map(
      ([name, child]): [string, JsonSchema] => [`.${name}`, child],
    );
  const listed = (key: string) =>
    ((node[key] ?? []) as JsonSchema[]).map((child): [string, JsonSchema] => ['', child]);
  const items = node.items ? [['[]', node.items as JsonSchema] satisfies [string, JsonSchema]] : [];
  return [...named('properties'), ...listed('anyOf'), ...listed('allOf'), ...items];
}

function check(node: JsonSchema, path: string, defs: JsonSchema, open: readonly string[]): void {
  const ref = node.$ref;
  if (typeof ref === 'string') {
    if (ref === '#' || open.includes(ref)) refuse(path, 'contains itself');
    const target = defs[ref.replace('#/$defs/', '')];
    if (!target) refuse(path, `points at ${ref}, which is not there`);
    check(target as JsonSchema, path, defs, [...open, ref]);
    return;
  }
  if ([node.type].flat().includes('object')) {
    const names = Object.keys(node.properties ?? {});
    if (names.length === 0) refuse(path, 'has no fixed fields (a record?), so it is always empty');
    const required = (node.required ?? []) as string[];
    const optional = names.filter((name) => !required.includes(name));
    if (optional.length > 0) refuse(path, `has optional fields (${optional.join(', ')}); use null`);
  }
  for (const [step, child] of children(node)) check(child, `${path}${step}`, defs, open);
}

/**
 * The JSON schema sent as the answer's format. The provider enforces the shape; limits it cannot
 * enforce (lengths, ranges, counts) become part of the description and are checked by zod when
 * the answer arrives. Shapes that the provider refuses, or that would quietly lose data, throw
 * here, with the stand-in too, so a test finds them before a paid call does.
 */
export function answerSchema(schema: z.ZodType): JsonSchema {
  const sent = zodOutputFormat(schema).schema;
  if (sent.type !== 'object') refuse('', 'is not an object');
  check(sent, '', (sent.$defs ?? {}) as JsonSchema, []);
  return sent;
}
