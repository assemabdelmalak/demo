import { join } from 'node:path';

import { Font } from '@react-pdf/renderer';

/**
 * Readex Pro (OFL) for every PDF the API draws (ADR-043). It comes as two subsets per weight
 * (Arabic and Latin, from Fontsource 5.3.1); every text uses both, Arabic first, and react-pdf
 * takes each character from the first font that has it.
 */

// `dist/common` and `src/common` are both two levels under the package, where `assets` is.
const FONTS = join(__dirname, '..', '..', 'assets', 'fonts');
export const PDF_FONTS = ['ReadexArabic', 'ReadexLatin'];

let registered = false;
export function registerPdfFonts(): void {
  if (registered) return;
  registered = true;
  for (const [family, subset] of [
    ['ReadexArabic', 'arabic'],
    ['ReadexLatin', 'latin'],
  ] as const) {
    Font.register({
      family,
      fonts: [400, 600].map((fontWeight) => ({
        src: join(FONTS, `readex-pro-${subset}-${String(fontWeight)}-normal.woff`),
        fontWeight,
      })),
    });
  }
  // Labels, names and addresses are never split across lines with a hyphen.
  Font.registerHyphenationCallback((word) => [word]);
}

/**
 * A name, label or note as a PDF can draw it. react-pdf draws a soft hyphen (U+00AD, invisible) with
 * the font of the character before it, so a text that starts with one has no font and the whole
 * document fails (security review of Phase 5, L5). Nothing is hyphenated here, so it is left out.
 */
export function pdfText(text: string): string {
  return text.replaceAll('\u00AD', '');
}
