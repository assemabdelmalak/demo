'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRef } from 'react';

import { type Locale } from '@radd/shared';
import { Alert, Button } from '@radd/ui';

import { useMenuTranslation } from './menu-translation';
import { TranslationCheck } from './translation-check';

import { localizedName } from '@/lib/menu-categories';
import { localesToCheck, type TranslationToCheck } from '@/lib/translations';

/**
 * In a drawer: what AI wrote on this dish, category or group, language by language, to call right or to
 * change in the fields below (P6-T04.b). It speaks of the words as saved, not as typed.
 */
export function TranslationNotes({ of, entity }: Pick<TranslationToCheck, 'of' | 'entity'>) {
  const t = useTranslations('translation.check');
  const reader = useLocale();
  const { draft } = useMenuTranslation();
  const box = useRef<HTMLDivElement>(null);
  const locales = localesToCheck(entity, draft.enabledLocales);
  const entry = { of, entity, locales } as TranslationToCheck;
  return (
    <div ref={box} tabIndex={-1} className="outline-none" data-testid="translation-notes">
      {locales.length > 0 ? (
        <div className="flex flex-col gap-4 rounded-card border border-border p-3">
          <p className="text-small">{t('inDrawer')}</p>
          {locales.map((locale) => (
            <TranslationCheck
              key={locale}
              entry={entry}
              locale={locale}
              name={localizedName(entity.name, reader, draft.defaultLocale)}
              onAccepted={() => box.current?.focus()}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * An edit changed the words that AI translated from, and its old translation is still there: say so before
 * the save, and offer to empty it, after which "Translate missing" makes a new one.
 */
export function OutdatedTranslations({
  outdated,
  onEmpty,
  mayEmpty,
}: {
  outdated: readonly { field: 'name' | 'description'; locale: Locale }[];
  onEmpty: (one: { field: 'name' | 'description'; locale: Locale }) => void;
  /** A name in the restaurant's first language can be changed, never left empty. */
  mayEmpty: (one: { field: 'name' | 'description'; locale: Locale }) => boolean;
}) {
  const t = useTranslations('translation.outdated');
  const tLanguage = useTranslations('contentLanguage');
  if (outdated.length === 0) return null;
  return (
    <Alert tone="info">
      <ul className="flex flex-col gap-2">
        {outdated.map((one) => {
          const language = tLanguage(one.locale);
          return (
            <li key={`${one.field}.${one.locale}`} className="flex flex-col items-start gap-1">
              {t(one.field, { language })}
              {mayEmpty(one) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onEmpty(one);
                  }}
                >
                  {t(`empty.${one.field}`, { language })}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Alert>
  );
}
