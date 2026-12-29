'use client';

import { TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';

import {
  allergenName,
  draftAllergenHints,
  formatMoney,
  type ImportDraftDish,
  type LocalizedText,
  machineLocales,
} from '@radd/shared';
import { Button, cn, StatusChip, type StatusTone } from '@radd/ui';

import { DraftTexts, textLocales } from './draft-texts';

import { MachineMark } from '@/components/translation/machine-mark';
import { consoleLocale } from '@/lib/allergens';
import { dishNeeds, type DishState, printedPrices, type ReviewRules } from '@/lib/import-review';
import { localizedName } from '@/lib/menu-categories';

const TONES: Record<DishState, StatusTone> = {
  accepted: 'ready',
  left_out: 'served',
  look: 'waiting',
  clear: 'draft',
};

export const dishAnchor = (id: string) => `draft-dish-${id}`;

/** A dish of the draft as it was read, with why it needs a look, and what the owner decides (P6-T03.b). */
export function DraftDishCard({
  dish,
  state,
  rules,
  alsoOn,
  saving,
  onDecide,
  onEdit,
}: {
  dish: ImportDraftDish;
  state: DishState;
  rules: ReviewRules;
  /** Names of the other pages that print it. */
  alsoOn: readonly string[];
  saving: boolean;
  onDecide: (decision: ImportDraftDish['decision']) => void;
  onEdit: () => void;
}) {
  const t = useTranslations('imports.review');
  const id = useId();
  const locale = useLocale();
  const name = localizedName(dish.name, locale, rules.defaultLocale);
  const needs = state === 'look' ? dishNeeds(dish, rules) : [];
  const decided = state === 'accepted' || state === 'left_out';

  const button = (
    label: string,
    press: () => void,
    variant: 'primary' | 'secondary' | 'ghost' = 'secondary',
  ) => (
    <Button
      // A button never turns into another one under a finger: a second tap would undo the first.
      key={label}
      size="sm"
      variant={variant}
      aria-label={t('actionFor', { action: label, name })}
      aria-disabled={saving}
      onClick={() => {
        if (!saving) press();
      }}
    >
      {label}
    </Button>
  );

  return (
    <article
      aria-labelledby={`${id}-name`}
      className={cn(
        'flex flex-col gap-3 rounded-card border border-border bg-card p-3',
        state === 'look' && 'border-warning',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <h5
          id={`${id}-name`}
          // Where focus goes when the button that was pressed is gone.
          data-focus-heading=""
          tabIndex={-1}
          className="flex min-w-0 flex-col text-body font-semibold outline-none"
        >
          <DraftTexts
            text={dish.name}
            meta={dish.translationMeta}
            field="name"
            first={rules.defaultLocale}
            className="not-first:text-small not-first:font-normal"
          />
        </h5>
        <StatusChip tone={TONES[state]}>{t(`state.${state}`)}</StatusChip>
      </div>
      <DishPrices dish={dish} rules={rules} />
      {state === 'left_out' ? null : <DishDetails dish={dish} rules={rules} alsoOn={alsoOn} />}
      {dish.menuItemId ? (
        <p className="text-small">{t(state === 'left_out' ? 'onMenuLeftOut' : 'onMenu')}</p>
      ) : null}
      {state === 'look' ? <DishFlags dish={dish} needs={needs} rules={rules} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {decided || needs.length > 0
          ? null
          : button(
              t(state === 'look' ? 'acceptChecked' : 'accept'),
              () => {
                onDecide('accepted');
              },
              'primary',
            )}
        {state === 'left_out'
          ? null
          : button(t('edit'), onEdit, needs.length > 0 ? 'primary' : 'secondary')}
        {decided
          ? button(
              t(state === 'accepted' ? 'undo' : 'takeIn'),
              () => {
                onDecide('pending');
              },
              state === 'accepted' ? 'ghost' : 'secondary',
            )
          : button(
              t('leaveOut'),
              () => {
                onDecide('left_out');
              },
              'ghost',
            )}
      </div>
    </article>
  );
}

function DishPrices({ dish, rules }: { dish: ImportDraftDish; rules: ReviewRules }) {
  const t = useTranslations('imports.review');
  const locale = useLocale();
  const printed = printedPrices(dish, rules.currency);
  return (
    <div className="flex flex-col gap-0.5 text-small">
      {dish.prices.length === 0 ? (
        <p>{t('noPrice')}</p>
      ) : (
        <ul className="flex flex-wrap gap-x-4 gap-y-0.5">
          {dish.prices.map(({ label, minor }, index) => {
            const size = localizedName(label, locale, rules.defaultLocale);
            return (
              <li key={index}>
                {size ? (
                  <>
                    <bdi>{size}</bdi>{' '}
                  </>
                ) : null}
                <bdi className="font-semibold tabular-nums">
                  {minor === null
                    ? t('noPrice')
                    : formatMoney(minor, rules.currency, consoleLocale(locale))}
                </bdi>
              </li>
            );
          })}
        </ul>
      )}
      <Printed texts={printed} />
    </div>
  );
}

/** What the paper menu says, word for word. */
export function Printed({ texts }: { texts: readonly string[] }) {
  const t = useTranslations('imports.review');
  if (texts.length === 0) return null;
  return (
    <p className="text-caption text-muted">
      {t('printed')}{' '}
      {texts.map((text, index) => (
        <span key={index}>
          {index > 0 ? ' · ' : null}
          <bdi>{text}</bdi>
        </span>
      ))}
    </p>
  );
}

function DishDetails({
  dish,
  rules,
  alsoOn,
}: {
  dish: ImportDraftDish;
  rules: ReviewRules;
  alsoOn: readonly string[];
}) {
  const t = useTranslations('imports.review');
  const tDish = useTranslations('menu.dish');
  const tAllergens = useTranslations('allergens');
  const locale = useLocale();
  const { defaultLocale, currency } = rules;
  const words = (text: LocalizedText) => localizedName(text, locale, defaultLocale);
  const list = (texts: readonly string[]) =>
    texts.map((text, index) => (
      <span key={index}>
        {index > 0 ? t('comma') : null}
        <bdi>{text}</bdi>
      </span>
    ));
  const machine = (field: 'ingredients' | 'options', texts: readonly LocalizedText[]) => {
    const marked = machineLocales(dish.translationMeta, field);
    const shown = texts.some((text) =>
      marked.some((one) => one === textLocales(text, locale, defaultLocale)[0]),
    );
    return shown ? <MachineMark /> : null;
  };
  const labels = [
    ...dish.tags.map((tag) => tDish(`tag.${tag}`)),
    ...(dish.spicy ? [t('spicy')] : []),
    ...dish.diets.map(({ tag, words: seen }) =>
      seen
        ? t('dietPrinted', { diet: tDish(`diet.${tag}`), words: `\u2068${seen}\u2069` })
        : tDish(`diet.${tag}`),
    ),
  ];
  const hints = draftAllergenHints(dish);

  return (
    <div className="flex flex-col gap-1.5 text-small">
      <div className="flex flex-col gap-0.5 empty:hidden">
        <DraftTexts
          text={dish.description}
          meta={dish.translationMeta}
          field="description"
          first={defaultLocale}
        />
      </div>
      {dish.ingredients.length > 0 ? (
        <Detail label={t('ingredients')}>
          {list(dish.ingredients.map(words))} {machine('ingredients', dish.ingredients)}
        </Detail>
      ) : null}
      {dish.options.length > 0 ? (
        <Detail label={t('options')}>
          {list(
            dish.options.map(({ name, minor }) =>
              minor === null
                ? `${words(name)} (${t('noPrice')})`
                : minor === 0
                  ? words(name)
                  : `${words(name)} \u2066+${formatMoney(minor, currency, consoleLocale(locale))}\u2069`,
            ),
          )}{' '}
          {machine(
            'options',
            dish.options.map(({ name }) => name),
          )}
        </Detail>
      ) : null}
      {labels.length > 0 ? <Detail label={t('labels')}>{list(labels)}</Detail> : null}
      {dish.claims.length > 0 ? <Detail label={t('claims')}>{list(dish.claims)}</Detail> : null}
      {hints.length > 0 ? (
        <Detail label={t('allergens')}>
          {list(
            hints.map(({ allergen, status, source, reason }) => {
              const said = reason ? words(reason) : '';
              const values = {
                source: tAllergens(`suggestionSource.${source}`),
                status: tAllergens(`status.${status}`),
              };
              const text = said
                ? tAllergens('suggestionWithReason', { ...values, reason: `\u2068${said}\u2069` })
                : tAllergens('suggestion', values);
              return `${allergenName(allergen, consoleLocale(locale))}: ${text}`;
            }),
          )}
        </Detail>
      ) : null}
      {alsoOn.length > 0 ? (
        <p className="text-muted">{t('alsoOn', { pages: alsoOn.join(t('comma')) })}</p>
      ) : null}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p>
      <span className="text-muted">{label}</span> {children}
    </p>
  );
}

/** Why a person must look at this dish, in words, and what it still needs. */
export function DishFlags({
  dish,
  needs,
  rules,
}: {
  dish: ImportDraftDish;
  needs: readonly ReturnType<typeof dishNeeds>[number][];
  rules: ReviewRules;
}) {
  const t = useTranslations('imports.review');
  const tFlags = useTranslations('imports.flags.dish');
  const tLanguage = useTranslations('contentLanguage');
  if (dish.flags.length === 0 && needs.length === 0) return null;
  return (
    <ul
      className="flex flex-col gap-1.5 rounded-input bg-line/40 p-3 text-small"
      data-dish-flags=""
    >
      {dish.flags.map((flag) => (
        <Reason key={flag}>
          {tFlags(flag)}
          {flag === 'readers_disagree' && dish.secondReading ? (
            <>
              {' '}
              {t('secondReading')}{' '}
              <bdi className="font-semibold">{dish.secondReading.join(' / ')}</bdi>
            </>
          ) : null}
          {flag === 'unsure' && dish.unsure.length > 0 ? (
            <>
              {' '}
              {t('unsureOf', {
                fields: dish.unsure.map((one) => t(`field.${one}`)).join(t('comma')),
              })}
            </>
          ) : null}
        </Reason>
      ))}
      {needs.map((need) => (
        <Reason key={need}>
          {t(`needs.${need}`, { language: tLanguage(rules.defaultLocale) })}
        </Reason>
      ))}
    </ul>
  );
}

function Reason({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
      <span>{children}</span>
    </li>
  );
}
