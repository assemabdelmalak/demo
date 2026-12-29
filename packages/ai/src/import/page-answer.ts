import { z } from 'zod';

import {
  ALLERGEN_CODES,
  CURRENCIES,
  DIET_TAGS,
  IMPORT_LEGIBILITY,
  IMPORT_UNSURE_FIELDS,
  LOCALES,
} from '@radd/shared';

/**
 * What the models are asked to answer for a menu page (ADR-077). Prices come back as they are
 * printed; code reads them. There is no place for a person, a phone number or an address.
 *
 * No field is nullable: an empty text or list says "none". Older models count every nullable field
 * towards a limit on the format's size, and P6-T06 compares with one.
 */

/** Far above anything printed; code cuts to what a menu can hold. */
const text = z.string().max(3_000);
const inLanguage = z.object({ lang: z.enum(LOCALES), text });
const price = z.object({
  /** The size or portion it is for; empty when there is none. */
  label: text,
  price_text: text,
  currency: z.enum([...CURRENCIES, 'none']),
});

/** Tags the model may report when they are printed; `spicy` is a level on our dishes. */
export const PRINTED_MARKS = [
  'new',
  'chef_pick',
  'popular',
  'signature',
  'seasonal',
  'spicy',
] as const;

const dishAnswer = z.object({
  names: z.array(inLanguage).max(6),
  descriptions: z.array(inLanguage).max(6),
  prices: z.array(price).max(20),
  options: z.array(price).max(40),
  ingredients: z.array(text).max(50),
  diets: z.array(z.object({ tag: z.enum(DIET_TAGS), words: text })).max(10),
  marks: z.array(z.enum(PRINTED_MARKS)).max(10),
  allergens: z
    .array(
      z.object({
        allergen: z.enum(ALLERGEN_CODES),
        says: z.enum(['contains', 'may_contain', 'without']),
        words: text,
      }),
    )
    .max(20),
  handwritten: z.boolean(),
  unsure: z.array(z.enum(IMPORT_UNSURE_FIELDS)).max(10),
});

export const menuPageAnswer = z.object({
  is_menu: z.boolean(),
  handwritten: z.boolean(),
  legibility: z.enum(IMPORT_LEGIBILITY),
  /** Printed once for the whole page. */
  currency: z.enum([...CURRENCIES, 'none']),
  price_notes: z.array(text).max(20),
  categories: z
    .array(z.object({ names: z.array(inLanguage).max(6), dishes: z.array(dishAnswer).max(200) }))
    .max(60),
  unread_lines: z.array(text).max(100),
});
export type MenuPageAnswer = z.infer<typeof menuPageAnswer>;
export type DishAnswer = z.infer<typeof dishAnswer>;
export type PriceAnswer = z.infer<typeof price>;

/** The second reader's: names and prices only, so that it cannot lean on the first one's work. */
export const priceCheckAnswer = z.object({
  dishes: z.array(z.object({ name: text, prices: z.array(text).max(20) })).max(400),
});
export type PriceCheckAnswer = z.infer<typeof priceCheckAnswer>;
