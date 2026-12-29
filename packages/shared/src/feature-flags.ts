/**
 * Switches the platform's admins set for one organisation or, without one, for all
 * (`feature_flags`), and what holds while nobody has set them. Only the admin role writes them.
 */
export const FEATURE_FLAG_DEFAULTS = {
  /** Every AI feature of the organisation (ADR-075). `AI_ENABLED=false` switches off all of them. */
  ai: true,
} as const satisfies Record<string, boolean>;

export type FeatureFlag = keyof typeof FEATURE_FLAG_DEFAULTS;
