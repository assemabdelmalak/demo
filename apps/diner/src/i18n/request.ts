import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';

import {
  isUiLocale,
  LOCALE_COOKIE,
  type Messages,
  resolveUiLocale,
  withFallbackMessages,
} from '@radd/shared/i18n';

import en from '../../messages/en.json';

import { localeSourceOf, PATH_HEADER } from '@/lib/locale-source';
import { getPreview, getRestaurant, getTable } from '@/lib/menu-data.server';
import { getReceipt } from '@/lib/receipt-data.server';

/**
 * The default language of the restaurant the page belongs to, or undefined on pages that belong
 * to none, or when it cannot be looked up (the page then shows its own error in English). The
 * lookups are the page's own, made once per request (`cache`), so this adds no API call.
 */
async function restaurantDefault(): Promise<string | undefined> {
  const source = localeSourceOf((await headers()).get(PATH_HEADER));
  if (!source) return undefined;
  try {
    if (source.kind === 'preview') {
      return (await getPreview(source.token))?.snapshot.restaurant.defaultLocale;
    }
    if (source.kind === 'receipt') {
      return (await getReceipt(source.token))?.restaurant.defaultLocale;
    }
    const found =
      source.kind === 'table' ? await getTable(source.qrToken) : await getRestaurant(source.slug);
    return found.kind === 'ok' ? found.value.restaurant.defaultLocale : undefined;
  } catch {
    return undefined;
  }
}

/**
 * ADR-009: the language switch cookie, else the restaurant's default language (on its menu, dish,
 * preview and receipt pages), else English. Accept-Language is deliberately ignored.
 */
export default getRequestConfig(async () => {
  const cookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = resolveUiLocale({
    cookie,
    // Only looked up when the diner has not chosen: their choice always wins.
    restaurantDefault: isUiLocale(cookie) ? undefined : await restaurantDefault(),
  });
  const localized = (await import(`../../messages/${locale}.json`)) as { default: Messages };
  return { locale, messages: withFallbackMessages(en, localized.default) };
});
