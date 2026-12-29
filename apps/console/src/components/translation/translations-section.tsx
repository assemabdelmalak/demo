'use client';

import { BookOpen } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@radd/ui';

import { useMenuTranslation } from './menu-translation';
import { TranslateMissing } from './translate-missing';
import { TranslationCheck } from './translation-check';

import { SettingsSection } from '@/components/settings/settings-section';
import { localizedName } from '@/lib/menu-categories';
import { restaurantPath } from '@/lib/navigation';
import { translationsToCheck, type TranslationToCheck } from '@/lib/translations';

const ENTRIES_AT_ONCE = 5;

/**
 * The menu's languages in one place (P6-T04.b, ADR-079): fill what is missing, go through what AI wrote,
 * entry by entry, and the restaurant's own words. There is no button that calls everything right at once:
 * the point of the mark is that a person read it.
 */
export function TranslationsSection({ onEdit }: { onEdit: (entry: TranslationToCheck) => void }) {
  const t = useTranslations('translation');
  const tLanguage = useTranslations('contentLanguage');
  const reader = useLocale();
  const { draft } = useMenuTranslation();
  const [limit, setLimit] = useState(ENTRIES_AT_ONCE);
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const languages = new Intl.ListFormat(reader, { type: 'conjunction' }).format(
    draft.enabledLocales.map((locale) => tLanguage(locale)),
  );
  const entries = translationsToCheck(draft);
  const count = entries.reduce((sum, { locales }) => sum + locales.length, 0);

  const checkButtons = () => [
    ...(list.current?.querySelectorAll<HTMLElement>('[data-check]') ?? []),
  ];
  /** Where the button stood that was pressed, until the list without it is on the screen. */
  const leaving = useRef(-1);
  const accepted = () => {
    // Somebody who went on meanwhile stays where they are (-1).
    leaving.current = checkButtons().findIndex((button) => button === document.activeElement);
  };
  /** The one that was called right is gone: the focus moves to the one that took its place. */
  useEffect(() => {
    const place = leaving.current;
    leaving.current = -1;
    // The focus falls to the page when its button goes; anywhere else, somebody moved it there.
    if (place < 0 || document.activeElement !== document.body) return;
    const left = checkButtons();
    if (left.length === 0) heading.current?.focus();
    else left[Math.min(place, left.length - 1)]?.focus();
  }, [draft]);

  return (
    <SettingsSection
      id="translations"
      title={t('title')}
      description={
        draft.enabledLocales.length < 2 ? (
          <>
            {t('oneLanguage')}{' '}
            <Link
              href={`${restaurantPath(draft.restaurantId, 'settings')}#languages`}
              className="font-semibold text-primary underline"
            >
              {t('toLanguages')}
            </Link>
          </>
        ) : (
          t('languages', { languages })
        )
      }
    >
      <TranslateMissing place="menu" />
      {draft.enabledLocales.length > 1 ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 ref={heading} tabIndex={-1} className="text-body font-semibold outline-none">
              {t('check.title', { count })}
            </h3>
            {count > 0 ? <p className="text-small text-muted">{t('check.intro')}</p> : null}
          </div>
          {count > 0 ? (
            <ul ref={list} className="flex flex-col gap-3">
              {entries.slice(0, limit).map((entry) => {
                const { of, entity, locales } = entry;
                const name = localizedName(entity.name, reader, draft.defaultLocale);
                return (
                  <li
                    key={entity.id}
                    data-to-check={of}
                    className="flex min-w-0 flex-col gap-3 rounded-card border border-border p-3"
                  >
                    <h4 className="text-small font-semibold">
                      <bdi>{name}</bdi>{' '}
                      <span className="font-normal text-muted">{t(`check.of.${of}`)}</span>
                    </h4>
                    {locales.map((locale) => (
                      <TranslationCheck
                        key={locale}
                        entry={entry}
                        locale={locale}
                        name={name}
                        onEdit={() => {
                          onEdit(entry);
                        }}
                        onAccepted={accepted}
                      />
                    ))}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {entries.length > limit ? (
            <Button
              type="button"
              variant="ghost"
              className="self-start"
              onClick={() => {
                setLimit(limit + 4 * ENTRIES_AT_ONCE);
              }}
            >
              {t('check.more', { count: entries.length - limit })}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <Button asChild variant="secondary" className="self-start">
          <Link href={`${restaurantPath(draft.restaurantId)}/glossary`}>
            <BookOpen aria-hidden="true" />
            {t('glossary.link')}
          </Link>
        </Button>
        <p className="text-small text-muted">{t('glossary.linkHint')}</p>
      </div>
    </SettingsSection>
  );
}
