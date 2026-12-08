import { z } from 'zod';

/**
 * Restaurant theme presets (UX §3). The colours live in `packages/ui`; the IDs live here because
 * the API validates `restaurants.theme` against them and the UI resolves them.
 */
export const THEME_PRESETS = ['zaatar', 'corniche', 'sumac', 'rooftop', 'plain'] as const;
export type ThemePreset = (typeof THEME_PRESETS)[number];

export const DEFAULT_THEME_PRESET: ThemePreset = 'zaatar';

/** `#rrggbb`, stored in lower case. Short forms and named colours are refused. */
export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #4e6b2f')
  .toLowerCase();

/**
 * `restaurants.theme` (DATA_MODEL §3, ADR-037): a preset and an optional primary colour. The
 * readable text colour on the primary is derived (`readableOn` in `packages/ui`), never stored.
 * The font pair, corner style and dark switch of DATA_MODEL §3 wait until a task asks for them.
 */
export const restaurantThemeSchema = z.strictObject({
  preset: z.enum(THEME_PRESETS),
  primaryColor: hexColorSchema.optional(),
});
export type RestaurantTheme = z.infer<typeof restaurantThemeSchema>;
