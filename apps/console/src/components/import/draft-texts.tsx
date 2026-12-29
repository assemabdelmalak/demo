'use client';

import { useLocale, useTranslations } from 'next-intl';

import {
  type Locale,
  LOCALES,
  type LocalizedText,
  machineLocales,
  type TranslatedField,
  type TranslationMeta,
} from '@radd/shared';
import { cn } from '@radd/ui';

/** A text of the draft in every language it has, the reader's first, saying which AI translated. */
export function DraftTexts({
  text,
  meta,
  field,
  first,
  className,
}: {
  text: LocalizedText;
  meta: TranslationMeta;
  field: TranslatedField;
  /** The language to begin with, when the reader's is missing. */
  first: Locale;
  className?: string;
}) {
  const machine = machineLocales(meta, field);
  return textLocales(text, useLocale(), first).map((locale) => (
    <span key={locale} className={cn('flex flex-wrap items-baseline gap-x-2', className)}>
      <bdi lang={locale}>{text[locale]}</bdi>
      {machine.includes(locale) ? <MachineMark /> : null}
    </span>
  ));
}

/** The languages a text has: the reader's, then the restaurant's, then the others. */
export function textLocales(text: LocalizedText, reader: string, first: Locale): Locale[] {
  const rank = (locale: Locale) => (locale === reader ? 0 : locale === first ? 1 : 2);
  return LOCALES.filter((locale) => text[locale]?.trim()).sort((a, b) => rank(a) - rank(b));
}

export function MachineMark() {
  const t = useTranslations('imports.review');
  return <span className="text-caption font-normal text-muted italic">{t('machine')}</span>;
}
