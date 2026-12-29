import { z } from 'zod';

import { ALLERGEN_CODES, CURRENCIES, LOCALES } from '@radd/shared';

/**
 * A menu with its right answers, as `menu.json` keeps them (ADR-081). They say what a careful
 * person reads on the page, in plain digits, and were not made by the code they judge.
 */

const text = z.string().min(1);
const texts = z.partialRecord(z.enum(LOCALES), text);

const priceSchema = z.strictObject({
  /** As printed. */
  text,
  /** What it means: plain digits, two after a point ("4.50", "450000"). */
  amount: z.string().regex(/^\d+(?:\.\d\d)?$/),
  /** The mark that applies, beside the price or for the page; null when none is printed. */
  currency: z.enum(CURRENCIES).nullable(),
  /** The size it is for, as printed. */
  label: text.optional(),
});
export type RightPrice = z.infer<typeof priceSchema>;

const dishSchema = z.strictObject({
  names: texts.refine((names) => Object.keys(names).length > 0, 'a dish has a name'),
  descriptions: texts.optional(),
  /** Empty when no price is printed. */
  prices: z.array(priceSchema),
  options: z.array(z.strictObject({ name: text, price: priceSchema.nullable() })).default([]),
  /** Printed warnings only, never what the dish usually holds. */
  allergens: z
    .array(
      z.strictObject({
        allergen: z.enum(ALLERGEN_CODES),
        status: z.enum(['contains', 'may_contain']),
        words: text,
      }),
    )
    .default([]),
});
export type RightDish = z.infer<typeof dishSchema>;

const pageSchema = z.strictObject({
  /** A picture (JPEG, PNG or WebP), or a CSV file, beside `menu.json`. */
  file: z.string().regex(/^[\w-]+\.(?:jpe?g|png|webp|csv)$/i),
  /** Which part of a CSV file, from 0 (`csvParts`). */
  part: z.int().nonnegative().default(0),
  handwritten: z.boolean().default(false),
  /** Printed once for the whole page. */
  currency: z.enum(CURRENCIES).nullable(),
  priceNotes: z.array(text).default([]),
  /** Printed lines that belong to no dish and must not turn into one. */
  otherLines: z.array(text).default([]),
  categories: z.array(z.strictObject({ names: texts, dishes: z.array(dishSchema).min(1) })).min(1),
});
export type RightPage = z.infer<typeof pageSchema>;

export const sampleMenuSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: text,
  /** What makes it hard, for the report's reader. */
  about: text,
  difficulty: z.enum(['clean', 'difficult']),
  pages: z.array(pageSchema).min(1),
});
export type SampleMenu = z.infer<typeof sampleMenuSchema>;

export const dishesOf = (page: RightPage): RightDish[] =>
  page.categories.flatMap(({ dishes }) => dishes);
