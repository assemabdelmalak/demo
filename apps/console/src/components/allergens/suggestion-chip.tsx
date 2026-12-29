'use client';

import { useLocale, useTranslations } from 'next-intl';

import { type AllergenCode, allergenName, type Locale } from '@radd/shared';
import { AllergenIcon, AllergenStatusIcon, Button } from '@radd/ui';

import { type AllergenSuggestion, consoleLocale } from '@/lib/allergens';
import { localizedName } from '@/lib/menu-categories';

/**
 * A suggestion as a button to accept (ALLERGEN_SAFETY §3.2): who suggests what, and why. It is never
 * shown as a choice already made.
 */
export function SuggestionChip({
  allergen,
  suggestion,
  defaultLocale,
  named = false,
  onAccept,
}: {
  allergen: AllergenCode;
  suggestion: AllergenSuggestion;
  defaultLocale: Locale;
  /** Says the allergen too, where nothing around it does. */
  named?: boolean;
  onAccept: () => void;
}) {
  const t = useTranslations('allergens');
  const uiLanguage = useLocale();
  const name = allergenName(allergen, consoleLocale(uiLanguage));
  const values = {
    source: t(`suggestionSource.${suggestion.source ?? 'owner'}`),
    status: t(`status.${suggestion.status}`),
  };
  // Printed words can be in the other language: they keep their own direction.
  const reason = localizedName(suggestion.reason ?? {}, uiLanguage, defaultLocale);
  const text = reason
    ? t('suggestionWithReason', { ...values, reason: `\u2068${reason}\u2069` })
    : t('suggestion', values);
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      className="h-auto max-w-full self-start border-dashed py-1.5 text-start"
      {...(named
        ? {}
        : {
            'aria-label': t('useSuggestion', { allergen: name }),
            'aria-description': text,
          })}
      onClick={onAccept}
    >
      {named ? (
        <AllergenIcon allergen={allergen} className="size-5" />
      ) : (
        <AllergenStatusIcon status={suggestion.status} className="size-4" />
      )}
      <span className="min-w-0">
        {named ? <span className="font-semibold">{name}: </span> : null}
        <span className={named ? 'font-normal' : undefined}>{text}</span>
      </span>
    </Button>
  );
}
