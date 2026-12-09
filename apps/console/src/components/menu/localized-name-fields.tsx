'use client';

import { useTranslations } from 'next-intl';
import { type FieldErrors, type UseFormRegister } from 'react-hook-form';

import { type Locale, LOCALES } from '@radd/shared';
import { Field, Input } from '@radd/ui';

import { useFieldMessage, type ValidationField } from '@/components/auth/form-messages';
import { type LocalizedForm } from '@/lib/restaurant-settings';

/**
 * The languages to show name inputs for: the enabled ones, and any other that already has text,
 * so a name typed before a language was switched off can still be seen and changed.
 */
export function shownLocales(enabled: readonly string[], ...texts: LocalizedForm[]): Locale[] {
  return LOCALES.filter(
    (locale) => enabled.includes(locale) || texts.some((text) => text[locale].trim() !== ''),
  );
}

/** One name input per shown language; the default language's is marked required if it is. */
export function LocalizedNameFields<F extends { name: LocalizedForm }>({
  locales,
  defaultLocale,
  register,
  errors,
  label,
  messageField,
  requireDefault = true,
}: {
  locales: readonly Locale[];
  defaultLocale: string;
  /** Categories need the default language's name; stations any one language. */
  requireDefault?: boolean;
  register: UseFormRegister<F>;
  errors: FieldErrors<F>;
  /** "Name in {language}". */
  label: (language: string) => string;
  messageField: ValidationField;
}) {
  const t = useTranslations('menu');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const nameErrors = errors.name as FieldErrors<LocalizedForm> | undefined;
  // `register` is typed for the whole form; every form here has `name.<locale>`.
  const registerName = register as unknown as UseFormRegister<{ name: LocalizedForm }>;
  return (
    <>
      {locales.map((locale) => (
        <Field
          key={locale}
          label={label(tLanguage(locale))}
          required={requireDefault && locale === defaultLocale}
          hint={requireDefault && locale === defaultLocale ? t('nameRequired') : undefined}
          error={message(messageField, nameErrors?.[locale])}
        >
          {(wiring) => (
            <Input
              {...wiring}
              lang={locale}
              dir={locale === 'ar' ? 'rtl' : 'ltr'}
              autoComplete="off"
              {...registerName(`name.${locale}`)}
            />
          )}
        </Field>
      ))}
    </>
  );
}
