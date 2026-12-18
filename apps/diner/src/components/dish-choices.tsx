'use client';

import { type ReactNode, useState } from 'react';

import { type Locale } from '@radd/shared/i18n';
import {
  type DishSelection,
  type SelectableDish,
  selectionPrice,
  toggleOption,
} from '@radd/shared/menu/selection';
import { type CurrencyDisplay, formatPrice } from '@radd/shared/money';
import { AllergenIcon, AllergenStatusIcon, cn, Price } from '@radd/ui';

import { type DishGroup, type DishOption, type DishSize } from '@/lib/dish-detail';

export interface DishChoicesText {
  sizes: string;
  none: string;
  required: string;
  soldOut: string;
  price: string;
  /** "Adds: Milk", by option ID, for each option whose confirmed impact adds allergens. */
  adds: Record<string, string>;
  /** "Allergen impact of this option not confirmed" (ALLERGEN_SAFETY §4, ADR-052). */
  impactNotConfirmed: string;
  /** Each group's rule as diners read it ("Choose 1", "Optional"), by group ID. */
  rules: Record<string, string>;
}

const rowClass =
  'flex min-h-11 cursor-pointer items-center gap-3 py-1 has-[:disabled]:cursor-not-allowed';
const inputClass = 'size-5 shrink-0 accent-primary';

/**
 * The sizes and options of a dish, and its price with what the diner has chosen (UX §6.3,
 * ADR-052). Plain radio buttons and check boxes in fieldsets, server-rendered with the starting
 * choices, so they work and read well with no JavaScript; with it, the price follows each choice
 * and is announced. A choice changes nothing beyond this sheet: ordering comes in P4.
 *
 * `children` (the allergen section) sit between the options and the price, which stays at the
 * bottom of the sheet as its sticky last line. `action` (the bottom button, `DishCtaButton`) goes
 * under the price in that line, or last when the dish has no choices (it then brings its own).
 */
export function DishChoices({
  dishId,
  selectable,
  sizes,
  groups,
  initial,
  currency,
  lbpRate,
  locale,
  text,
  children,
  action,
}: {
  dishId: string;
  selectable: SelectableDish;
  sizes: DishSize[];
  groups: DishGroup[];
  initial: DishSelection;
  currency: CurrencyDisplay;
  lbpRate: number | null;
  locale: Locale;
  text: DishChoicesText;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const [selection, setSelection] = useState(initial);
  const chosen = new Set(selection.optionIds);
  const hasChoices = sizes.length > 0 || groups.length > 0;
  const price = formatPrice(selectionPrice(selectable, selection), currency, lbpRate, locale);

  return (
    <>
      {sizes.length > 0 ? (
        <fieldset className="flex flex-col" data-testid="dish-sizes">
          <legend className="mb-1 text-body font-semibold">{text.sizes}</legend>
          {sizes.map((size) => (
            <label key={size.id} className={rowClass}>
              <input
                type="radio"
                name={`size-${dishId}`}
                value={size.id}
                className={inputClass}
                checked={selection.variantId === size.id}
                onChange={() => {
                  setSelection({ ...selection, variantId: size.id });
                }}
              />
              <span className="min-w-0 flex-1">{size.name}</span>
              <Price primary={size.price.primary} secondary={size.price.secondary} />
            </label>
          ))}
        </fieldset>
      ) : null}
      {groups.map((group) => {
        const count = group.options.filter((option) => chosen.has(option.id)).length;
        const full = !group.single && count >= group.max;
        return (
          <fieldset key={group.id} className="flex flex-col" data-testid="option-group">
            <legend className="mb-1 flex w-full flex-wrap items-baseline gap-x-2">
              <span className="text-body font-semibold">{group.name}</span>
              <span className="text-small text-muted" data-testid="option-rule">
                {text.rules[group.id]}
              </span>
              {group.required ? (
                <span className="text-caption font-semibold text-ink">{text.required}</span>
              ) : null}
            </legend>
            {group.single && !group.required ? (
              <label className={rowClass}>
                <input
                  type="radio"
                  name={`group-${group.id}`}
                  value=""
                  className={inputClass}
                  checked={count === 0}
                  onChange={() => {
                    const current = group.options.find((option) => chosen.has(option.id));
                    if (current) {
                      setSelection(toggleOption(selectable, selection, current.id, false));
                    }
                  }}
                />
                <span className="min-w-0 flex-1">{text.none}</span>
              </label>
            ) : null}
            {group.options.map((option) => {
              const checked = chosen.has(option.id);
              const impactId = `impact-${option.id}`;
              const impact = optionImpact(option, text, impactId);
              return (
                <div key={option.id} className="flex flex-col" data-testid="option">
                  <label className={rowClass}>
                    <input
                      type={group.single ? 'radio' : 'checkbox'}
                      name={`group-${group.id}`}
                      value={option.id}
                      className={inputClass}
                      checked={checked}
                      disabled={option.soldOut || (!checked && full)}
                      aria-describedby={impact ? impactId : undefined}
                      onChange={(event) => {
                        setSelection(
                          toggleOption(selectable, selection, option.id, event.target.checked),
                        );
                      }}
                    />
                    <span className={cn('min-w-0 flex-1', option.soldOut && 'text-muted')}>
                      {option.name}
                      {option.soldOut ? (
                        <span className="ms-2 text-caption font-semibold text-ink">
                          {text.soldOut}
                        </span>
                      ) : null}
                    </span>
                    {option.extra ? (
                      <bdi className="text-small tabular-nums text-muted">{option.extra}</bdi>
                    ) : null}
                  </label>
                  {impact}
                </div>
              );
            })}
          </fieldset>
        );
      })}
      {children}
      {hasChoices ? (
        <div className="sticky bottom-0 -mx-4 flex flex-col gap-3 border-t border-line bg-surface px-4 py-3">
          <div
            className="flex items-center justify-between gap-3"
            aria-live="polite"
            data-testid="dish-price"
          >
            <span className="text-body font-semibold">{text.price}</span>
            <Price primary={price.primary} secondary={price.secondary} />
          </div>
          {action}
        </div>
      ) : (
        action
      )}
    </>
  );
}

/**
 * The line under an option about its allergens (UX §6.3, ALLERGEN_SAFETY §4): the allergens a
 * confirmed option adds, each with its icon and name, or that its impact is not confirmed; nothing
 * when the owner confirmed it adds none. It sits under the option's row, indented past the box,
 * and the box points to it, so a screen reader hears it with the option.
 */
function optionImpact(option: DishOption, text: DishChoicesText, id: string) {
  const impact = option.allergens;
  if (impact.kind === 'none') return null;
  return (
    <p
      id={id}
      className="flex items-start gap-1.5 ps-8 text-caption text-muted"
      data-testid="option-allergens"
      data-kind={impact.kind}
    >
      {impact.kind === 'notConfirmed' ? (
        <>
          <AllergenStatusIcon status="unknown" className="size-4 shrink-0" aria-hidden />
          {text.impactNotConfirmed}
        </>
      ) : (
        <>
          {impact.allergens.map(({ code }) => (
            <AllergenIcon key={code} allergen={code} className="size-4 shrink-0" aria-hidden />
          ))}
          {text.adds[option.id]}
        </>
      )}
    </p>
  );
}
