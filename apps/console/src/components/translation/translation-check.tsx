'use client';

import { Check, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import {
  type Locale,
  LOCALES,
  type LocalizedText,
  machineFields,
  machineWords,
  ownWords,
  textsOf,
  type TranslatedField,
} from '@radd/shared';
import { Button, useToast } from '@radd/ui';

import { MachineMark } from './machine-mark';
import { useMenuTranslation } from './menu-translation';
import { useAcceptTranslation } from './use-translation-api';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { failureMessage, isCode } from '@/lib/auth-errors';
import { type TranslationToCheck } from '@/lib/translations';

const direction = (locale: Locale) => (locale === 'ar' ? 'rtl' : 'ltr');

/**
 * What AI wrote on one category, dish or group of options in one language, beside the words it was made
 * from, with "Looks right" (P6-T04.b, ADR-079). The button sends the words on the screen: if the menu says
 * something else by then, nothing is marked as checked.
 */
export function TranslationCheck({
  entry,
  locale,
  name,
  onEdit,
  onAccepted,
}: {
  entry: TranslationToCheck;
  locale: Locale;
  /** What it is called in the reader's language. */
  name: string;
  /** Opens its drawer; not where the drawer is open already. */
  onEdit?: () => void;
  /** The mark is gone, and with it the button that had the focus. */
  onAccepted: () => void;
}) {
  const t = useTranslations('translation.check');
  const tLanguage = useTranslations('contentLanguage');
  const tErrors = useTranslations('errors');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const { draft, onMarks, refresh } = useMenuTranslation();
  const accept = useAcceptTranslation(draft.restaurantId);
  const [saving, setSaving] = useState(false);
  const headingId = useId();
  const { of, entity } = entry;
  const language = tLanguage(locale);

  const looksRight = async () => {
    if (saving) return;
    setSaving(true);
    const result = await accept({ of, id: entity.id, locale, seen: machineWords(entity, locale) });
    setSaving(false);
    if (result.ok) {
      onMarks(of, entity.id, result.data.translationMeta);
      onAccepted();
      return;
    }
    if (signedOut(result.failure)) return;
    if (isCode(result.failure, 'TRANSLATION_OUT_OF_DATE') || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('changed'), tone: 'danger' });
      await refresh();
      return;
    }
    const { key, values } = failureMessage(result.failure);
    toast({ title: tErrors(key, values), tone: 'danger' });
  };

  /** Where a text was translated from: the owner's or the printed words, in their first language. */
  const source = (text: LocalizedText, field: TranslatedField) => {
    const own = ownWords(text, entity.translationMeta, field);
    const from = [draft.defaultLocale, ...LOCALES].find(
      (candidate) => candidate !== locale && own[candidate]?.trim(),
    );
    return from ? { locale: from, text: own[from] ?? '' } : null;
  };

  return (
    <div role="group" aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2">
      <p id={headingId} className="flex flex-wrap items-baseline gap-x-2 text-small font-semibold">
        {language} <MachineMark />
      </p>
      <dl className="flex flex-col gap-2 text-small">
        {machineFields(entity, locale).map((field) => (
          <div key={field} className="flex flex-col gap-0.5">
            <dt className="text-caption text-muted">{t(`field.${field}`)}</dt>
            {textsOf(entity, field).map((text, index) => {
              if (!text[locale]) return null;
              const from = source(text, field);
              return (
                <dd key={index} className="flex min-w-0 flex-col break-words">
                  <span lang={locale} dir={direction(locale)} className="whitespace-pre-line">
                    {text[locale]}
                  </span>
                  {from ? (
                    <span
                      lang={from.locale}
                      dir={direction(from.locale)}
                      className="whitespace-pre-line text-muted"
                    >
                      {from.text}
                    </span>
                  ) : null}
                </dd>
              );
            })}
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-check={`${of}-${locale}`}
          aria-disabled={saving}
          aria-label={t('for', { action: t('accept'), name, language })}
          onClick={() => void looksRight()}
        >
          <Check aria-hidden="true" />
          {t('accept')}
        </Button>
        {onEdit ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={t('for', { action: t('edit'), name, language })}
            onClick={onEdit}
          >
            <Pencil aria-hidden="true" />
            {t('edit')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
