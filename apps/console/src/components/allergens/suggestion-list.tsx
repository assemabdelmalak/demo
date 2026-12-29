'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';

import { type AllergenCode, type Locale, type SuggestedStatus } from '@radd/shared';
import { Button } from '@radd/ui';

import { SuggestionChip } from './suggestion-chip';

import { type DishAllergens, openSuggestions } from '@/lib/allergens';

const DISHES_AT_ONCE = 5;

/**
 * The suggestions that still wait for the owner, dish by dish, above the matrix, whose cells have no
 * room for a reason (ADR-080). Each is accepted on its own: there is no button for all of them.
 */
export function SuggestionList({
  items,
  nameOf,
  defaultLocale,
  onAccept,
  onEmptied,
}: {
  items: readonly DishAllergens[];
  nameOf: (dish: DishAllergens) => string;
  defaultLocale: Locale;
  onAccept: (dish: DishAllergens, allergen: AllergenCode, status: SuggestedStatus) => void;
  /** The last one is gone, and with it the button that had the focus. */
  onEmptied: () => void;
}) {
  const t = useTranslations('allergens.suggest');
  const [limit, setLimit] = useState(DISHES_AT_ONCE);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const waiting = items.flatMap((dish) => {
    const suggestions = openSuggestions(dish);
    return suggestions.length > 0 ? [{ dish, suggestions }] : [];
  });
  if (waiting.length === 0) return null;
  const count = waiting.reduce((sum, { suggestions }) => sum + suggestions.length, 0);

  const buttons = () => [...(list.current?.querySelectorAll('button') ?? [])];
  const accept = (dish: DishAllergens, allergen: AllergenCode, status: SuggestedStatus) => {
    const place = buttons().findIndex((button) => button === document.activeElement);
    onAccept(dish, allergen, status);
    // The chip goes: the focus moves to the one that takes its place.
    requestAnimationFrame(() => {
      const left = buttons();
      if (left.length === 0) onEmptied();
      else left[Math.min(Math.max(place, 0), left.length - 1)]?.focus();
    });
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex max-w-3xl flex-col gap-3 rounded-card border border-border p-3"
    >
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-body font-semibold">
          {t('listTitle', { count })}
        </h2>
        <p className="text-small text-muted">{t('listIntro')}</p>
      </div>
      <ul ref={list} className="flex flex-col gap-4">
        {waiting.slice(0, limit).map(({ dish, suggestions }) => (
          <li key={dish.itemId}>
            <div
              role="group"
              aria-labelledby={`${id}-${dish.itemId}`}
              className="flex min-w-0 flex-col gap-2"
            >
              <h3 id={`${id}-${dish.itemId}`} className="text-small font-semibold">
                <bdi>{nameOf(dish)}</bdi>
              </h3>
              {suggestions.map(({ allergen, suggestion }) => (
                <SuggestionChip
                  key={allergen}
                  allergen={allergen}
                  suggestion={suggestion}
                  defaultLocale={defaultLocale}
                  named
                  onAccept={() => {
                    accept(dish, allergen, suggestion.status);
                  }}
                />
              ))}
            </div>
          </li>
        ))}
      </ul>
      {waiting.length > limit ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() => {
            setLimit(limit + 4 * DISHES_AT_ONCE);
          }}
        >
          {t('more', { count: waiting.length - limit })}
        </Button>
      ) : null}
    </section>
  );
}
