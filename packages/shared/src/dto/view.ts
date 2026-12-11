import { z } from 'zod';

/**
 * A string or null in a response. Zod writes a bare `z.string().nullable()` as
 * `type: ['string', 'null']`, which @nestjs/swagger reads on a DTO's own property as an array of
 * strings, so the generated client typed these fields `string[]`. Any annotation makes zod write
 * `anyOf` instead, which every tool reads right; a description is the useful one.
 */
export function nullableText(description: string) {
  return z.string().meta({ description }).nullable();
}

/** A whole number or null in a response, written as `anyOf` for the same reason. */
export function nullableInt(description: string) {
  return z.int().meta({ description }).nullable();
}
