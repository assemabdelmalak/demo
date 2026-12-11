import { type RestaurantTheme } from '@radd/shared';

import { contrastRatio, hoverShade, isHexColor, readableOn } from '../lib/contrast.js';
import { DEFAULT_PRESET, PRESET_IDS, PRESETS, type PresetId, type ThemeColors } from './presets.js';

export type { RestaurantTheme };

/**
 * A theme as it may arrive. `restaurantThemeSchema` (`@radd/shared`) validates what owners save,
 * but a stored, cached or older value is resolved defensively: an unknown preset or a malformed
 * colour falls back to the default.
 */
export type ThemeInput = { [K in keyof RestaurantTheme]?: string } | null | undefined;

export interface ResolvedTheme extends ThemeColors {
  preset: PresetId;
  dark: boolean;
  /** False when an owner-picked primary fails AA against the surface; the editor warns (P2-T01). */
  primaryMeetsAa: boolean;
}

function isPresetId(value: unknown): value is PresetId {
  return typeof value === 'string' && (PRESET_IDS as readonly string[]).includes(value);
}

/** Preset colours, with the owner's primary override and a contrast-safe `onPrimary`. */
export function resolveTheme(theme: ThemeInput): ResolvedTheme {
  const preset = isPresetId(theme?.preset) ? theme.preset : DEFAULT_PRESET;
  const base = PRESETS[preset];
  const primary = isHexColor(theme?.primaryColor) ? theme.primaryColor.toLowerCase() : base.primary;
  return {
    ...base,
    preset,
    primary,
    onPrimary: readableOn(primary),
    primaryMeetsAa: contrastRatio(primary, base.surface) >= 3,
  };
}

/** CSS custom properties consumed by tokens.css and the Tailwind theme. */
export function themeCssVariables(theme: ResolvedTheme): Record<`--${string}`, string> {
  return {
    '--surface': theme.surface,
    '--ink': theme.ink,
    '--muted': theme.muted,
    '--primary': theme.primary,
    '--on-primary': theme.onPrimary,
    '--primary-hover': hoverShade(theme.primary, readableOn(theme.primary)),
    '--accent': theme.accent,
    '--line': theme.line,
  };
}
