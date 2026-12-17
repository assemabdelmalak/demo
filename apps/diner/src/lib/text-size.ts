/**
 * The diner's text size (UX §9, P3-T08.b, ADR-058): A, A+ or A++, kept on the phone.
 *
 * The choice is `<html data-text-size>`; the diner's type scale multiplies by the `--text-scale`
 * that the attribute sets (`globals.css`), so every text token grows together and the layout
 * follows. The choice lives in `localStorage`, read by a small script at the top of every page
 * (`textSizeScript`) before anything paints: no flash of the wrong size, and it works the same on
 * a page the service worker saved. With JavaScript switched off there is no attribute, the menu
 * shows at its normal size and the control stays hidden (it could not keep a choice).
 *
 * Pure, with storage passed in, for unit tests; the header's control and the script use it.
 */

export const TEXT_SIZES = ['base', 'large', 'largest'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const DEFAULT_TEXT_SIZE: TextSize = 'base';

/** Where the choice is kept on the phone. */
export const TEXT_SIZE_STORAGE_KEY = 'radd:text-size';

/** The attribute on `<html>` that the type scale reads. */
export const TEXT_SIZE_ATTRIBUTE = 'data-text-size';

/** How much each size multiplies the type scale; `globals.css` repeats these. */
export const TEXT_SCALES: Readonly<Record<TextSize, number>> = {
  base: 1,
  large: 1.15,
  largest: 1.3,
};

export function isTextSize(value: unknown): value is TextSize {
  return typeof value === 'string' && (TEXT_SIZES as readonly string[]).includes(value);
}

/** The kept choice, or the default when there is none, it is unknown or storage is refused. */
export function readTextSize(storage: Pick<Storage, 'getItem'> | null): TextSize {
  try {
    const kept = storage?.getItem(TEXT_SIZE_STORAGE_KEY);
    return isTextSize(kept) ? kept : DEFAULT_TEXT_SIZE;
  } catch {
    return DEFAULT_TEXT_SIZE;
  }
}

/** Keeps the choice; the default is kept as no entry at all. A refused storage is ignored. */
export function writeTextSize(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null,
  size: TextSize,
): void {
  try {
    if (size === DEFAULT_TEXT_SIZE) storage?.removeItem(TEXT_SIZE_STORAGE_KEY);
    else storage?.setItem(TEXT_SIZE_STORAGE_KEY, size);
  } catch {
    // Private browsing or a full storage: the size still applies to this page.
  }
}

/**
 * The script at the top of every page: sets `<html data-text-size>` from the kept choice before
 * the page paints. Self-contained (no imports at run time) and built from the constants above.
 */
export function textSizeScript(): string {
  const sizes = JSON.stringify(TEXT_SIZES.filter((size) => size !== DEFAULT_TEXT_SIZE));
  return (
    `(function(){var s=null;try{s=localStorage.getItem(${JSON.stringify(TEXT_SIZE_STORAGE_KEY)})}catch(e){}` +
    `document.documentElement.setAttribute(${JSON.stringify(TEXT_SIZE_ATTRIBUTE)},` +
    `${sizes}.indexOf(s)<0?${JSON.stringify(DEFAULT_TEXT_SIZE)}:s)})()`
  );
}
