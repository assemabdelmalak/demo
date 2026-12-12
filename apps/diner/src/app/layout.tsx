import { type Metadata, type Viewport } from 'next';
import localFont from 'next/font/local';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { type ReactNode } from 'react';

import { loadPublicEnv } from '@radd/config/env';
import { dirFor, type UiLocale } from '@radd/shared/i18n';
import { DirectionProvider } from '@radd/ui';

import { PublicEnvScript } from '@/components/public-env-script';
import { ServiceWorkerSetup } from '@/components/service-worker-setup';
import { textSizeScript } from '@/lib/text-size';

import './globals.css';

// Readex Pro, self-hosted from Fontsource (OFL) so builds never depend on Google Fonts. One
// variable typeface in two files, Latin and Arabic: at most two font files on first load (UX §10).
// No metric-adjusted fallback: it would sit between the two faces in the stack, and the local
// Arial it uses has Arabic glyphs on Windows and macOS, so Arabic would render in Arial.
const readexLatin = localFont({
  src: '../../node_modules/@fontsource-variable/readex-pro/files/readex-pro-latin-wght-normal.woff2',
  weight: '160 700',
  variable: '--font-readex-latin',
  display: 'swap',
  adjustFontFallback: false,
});
const readexArabic = localFont({
  src: '../../node_modules/@fontsource-variable/readex-pro/files/readex-pro-arabic-wght-normal.woff2',
  weight: '160 700',
  variable: '--font-readex-arabic',
  display: 'swap',
  adjustFontFallback: false,
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta');
  return { title: t('title'), description: t('description') };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' };

/**
 * `sheet` is the dish sheet over the menu (`@sheet`, P3-T04.a): empty unless a dish was opened
 * from a menu page.
 */
export default async function RootLayout({
  children,
  sheet,
}: {
  children: ReactNode;
  sheet: ReactNode;
}) {
  const locale = (await getLocale()) as UiLocale;
  const env = loadPublicEnv('diner');
  return (
    // The service worker adds `data-saved-at` (a saved copy) or `data-requested` (the offline page)
    // to `<html>` before React runs (P3-T06), so React must not warn about them.
    <html
      suppressHydrationWarning
      lang={locale}
      dir={dirFor(locale)}
      className={`${readexLatin.variable} ${readexArabic.variable}`}
    >
      <head>
        {/* The diner's text size, A / A+ / A++ (ADR-058), set before anything paints. */}
        <script dangerouslySetInnerHTML={{ __html: textSizeScript() }} />
        {/* Opened early (P3-T08): pictures come from the CDN, and the API takes the device
            handshake, the live connection and the menu events, all with the device cookie. */}
        <link rel="preconnect" href={new URL(env.NEXT_PUBLIC_CDN_URL).origin} />
        <link
          rel="preconnect"
          href={new URL(env.NEXT_PUBLIC_API_URL).origin}
          crossOrigin="use-credentials"
        />
      </head>
      <body className="min-h-dvh antialiased">
        <PublicEnvScript env={env} />
        <ServiceWorkerSetup />
        <NextIntlClientProvider>
          <DirectionProvider dir={dirFor(locale)}>
            {children}
            {sheet}
          </DirectionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
