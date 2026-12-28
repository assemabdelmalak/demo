import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { answerSchema } from './answer-schema.js';

describe('answerSchema', () => {
  it('sends the shape, and the limits the provider cannot enforce as words', () => {
    const sent = answerSchema(
      z.object({
        name: z.string().max(200),
        prices: z.array(z.object({ text: z.string(), currency: z.enum(['USD', 'LBP']) })).max(8),
        confidence: z.number().min(0).max(1),
        note: z.string().nullable(),
      }),
    );
    expect(sent).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['name', 'prices', 'confidence', 'note'],
      properties: {
        name: { type: 'string' },
        prices: { type: 'array' },
        note: { type: ['string', 'null'] },
      },
      $defs: { __schema0: { type: 'object', additionalProperties: false } },
    });
    const properties = sent.properties as Record<string, Record<string, unknown>>;
    expect(properties.name).not.toHaveProperty('maxLength');
    expect(properties.name?.description).toContain('200');
    expect(properties.confidence).not.toHaveProperty('minimum');
    expect(properties.prices).not.toHaveProperty('maxItems');
  });

  it('takes the same part twice', () => {
    const Text = z.object({ text: z.string(), lang: z.enum(['ar', 'en', 'fr']) });
    expect(() => answerSchema(z.object({ name: Text, name_alt: Text.nullable() }))).not.toThrow();
  });

  const Category: z.ZodType = z.object({
    name: z.string(),
    get inside() {
      return z.array(Category);
    },
  });
  it.each([
    ['a list', z.array(z.string()), 'the root is not an object'],
    ['a record', z.object({ names: z.record(z.string(), z.string()) }), '.names has no fixed'],
    [
      'an optional field',
      z.object({ items: z.array(z.object({ a: z.string(), b: z.string().optional() })) }),
      '.items[] has optional fields (b)',
    ],
    ['a shape inside itself', z.object({ top: Category }), 'contains itself'],
  ])('refuses %s before any call is made', (_name, schema, message) => {
    expect(() => answerSchema(schema)).toThrow(message);
  });
});
