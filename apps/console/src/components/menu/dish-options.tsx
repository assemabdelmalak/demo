'use client';

import { ArrowDown, ArrowUp, Plus, TriangleAlert, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type Control, Controller, type FieldErrors } from 'react-hook-form';

import { type Locale } from '@radd/shared';
import { Button } from '@radd/ui';

import { useFieldMessage } from '@/components/auth/form-messages';
import { localizedName } from '@/lib/menu-categories';
import { type DishForm, type DishInput, MAX_ITEM_MODIFIER_GROUPS } from '@/lib/menu-items';
import {
  groupRule,
  type ModifierGroup,
  moveInList,
  unconfirmedOptions,
} from '@/lib/modifier-groups';

/**
 * The Options tab (P2-T05): which groups of options a diner chooses from for this dish, in the
 * order shown. Groups are made under Options on the menu page; here they are put on the dish or
 * taken off. Which groups a dish has is part of what its allergen confirmation vouches for;
 * their order is not.
 */
export function DishOptions({
  control,
  errors,
  groups,
  locale,
  defaultLocale,
}: {
  control: Control<DishForm, unknown, DishInput>;
  errors: FieldErrors<DishForm>;
  /** Every group of the restaurant. */
  groups: readonly ModifierGroup[];
  locale: string;
  defaultLocale: Locale;
}) {
  const t = useTranslations('menu.dish');
  const tOptions = useTranslations('menu.options');
  const message = useFieldMessage();
  const nameOf = (group: ModifierGroup) => localizedName(group.name, locale, defaultLocale);
  const listError = message(
    'modifierGroups',
    errors.modifierGroupIds?.root ?? errors.modifierGroupIds,
  );

  const summary = (group: ModifierGroup) => {
    const rule = groupRule(group.minSelect, group.maxSelect);
    return `${tOptions(`rule.${rule.key}`, rule.values)} · ${tOptions('optionCount', { count: group.options.length })}`;
  };

  if (groups.length === 0) {
    return <p className="text-small">{t('noGroups')}</p>;
  }

  return (
    <Controller
      control={control}
      name="modifierGroupIds"
      render={({ field }) => {
        const chosen = field.value;
        const byId = new Map(groups.map((group) => [group.id, group]));
        const attached = chosen.flatMap((id) => {
          const group = byId.get(id);
          return group ? [group] : [];
        });
        const others = groups.filter((group) => !chosen.includes(group.id));
        return (
          <div className="flex flex-col gap-5">
            <p className="text-small text-muted">{t('optionsHint')}</p>
            {listError ? (
              <p role="alert" className="text-caption font-semibold text-danger-text">
                {listError}
              </p>
            ) : null}
            <section aria-labelledby="dish-groups-on" className="flex flex-col gap-2">
              <h3 id="dish-groups-on" className="text-small font-semibold">
                {t('groupsOn')}
              </h3>
              {attached.length === 0 ? (
                <p className="text-small text-muted">{t('groupsNone')}</p>
              ) : (
                <ol className="flex flex-col divide-y divide-border rounded-card border border-border">
                  {attached.map((group, index) => (
                    <li key={group.id} className="flex items-center gap-1 p-2">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate font-semibold">
                          <bdi>{nameOf(group)}</bdi>
                        </span>
                        <span className="text-caption text-muted">{summary(group)}</span>
                        {unconfirmedOptions(group).length > 0 ? (
                          <span className="inline-flex items-center gap-1 text-caption font-semibold text-danger-text">
                            <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
                            {tOptions('unconfirmed', { count: unconfirmedOptions(group).length })}
                          </span>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t('moveUp', { name: nameOf(group) })}
                        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        aria-disabled={index === 0}
                        onClick={() => {
                          if (index > 0) field.onChange(moveInList(chosen, index, -1));
                        }}
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t('moveDown', { name: nameOf(group) })}
                        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        aria-disabled={index === attached.length - 1}
                        onClick={() => {
                          if (index < attached.length - 1) {
                            field.onChange(moveInList(chosen, index, 1));
                          }
                        }}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t('takeOff', { name: nameOf(group) })}
                        onClick={() => {
                          field.onChange(chosen.filter((id) => id !== group.id));
                        }}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            {others.length > 0 ? (
              <section aria-labelledby="dish-groups-add" className="flex flex-col gap-2">
                <h3 id="dish-groups-add" className="text-small font-semibold">
                  {t('groupsAdd')}
                </h3>
                <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
                  {others.map((group) => (
                    <li key={group.id} className="flex items-center gap-2 p-2">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate">
                          <bdi>{nameOf(group)}</bdi>
                        </span>
                        <span className="text-caption text-muted">{summary(group)}</span>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        aria-label={t('putOn', { name: nameOf(group) })}
                        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        aria-disabled={chosen.length >= MAX_ITEM_MODIFIER_GROUPS}
                        onClick={() => {
                          if (chosen.length < MAX_ITEM_MODIFIER_GROUPS) {
                            field.onChange([...chosen, group.id]);
                          }
                        }}
                      >
                        <Plus aria-hidden="true" />
                        {t('add')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        );
      }}
    />
  );
}
