/** WCAG 2.2 relative luminance and contrast, used to keep owner-picked colours AA (UX §3). */

const HEX = /^#([0-9a-f]{6})$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

function channel(value: number): number {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexChannels(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

/** AA for normal text. */
export const AA_TEXT = 4.5;

/** Black or white, whichever reads better on `background` (UX §3 "auto-pick onPrimary"). */
export function readableOn(background: string): '#000000' | '#ffffff' {
  return contrastRatio(background, '#ffffff') >= contrastRatio(background, '#000000')
    ? '#ffffff'
    : '#000000';
}

function hexChannels(hex: string): [number, number, number] {
  const match = HEX.exec(hex);
  if (!match?.[1]) throw new Error(`not a #rrggbb colour: ${hex}`);
  const n = Number.parseInt(match[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * The hover fill for a button whose text is `text`: `background` moved 10 % away from the text
 * colour (darker under white text, lighter under black). Fading the fill instead lowered the
 * text contrast below AA on hover, so a hovered button must never read worse than a resting one.
 */
export function hoverShade(background: string, text: '#000000' | '#ffffff'): string {
  const target = text === '#ffffff' ? 0 : 255;
  return `#${hexChannels(background)
    .map((value) => Math.round(value + (target - value) * 0.1))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}
