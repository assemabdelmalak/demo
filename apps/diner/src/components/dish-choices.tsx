'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useRef, useState } from 'react';

import { type OrderingMode } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import {
  type DishSelection,
  type SelectableDish,
  selectionPrice,
  toggleOption,
} from '@radd/shared/menu/selection';
import { type CurrencyDisplay, formatPrice } from '@radd/shared/money';
import { validateOrderLine } from '@radd/shared/ordering/order-line';
import { AllergenIcon, AllergenStatusIcon, Button, cn, Price } from '@radd/ui';

import {
  LeaveOut,
  NoteField,
  QuantityStepper,
  useDishOrderText,
} from '@/components/dish-order-controls';
import { menuEvents } from '@/lib/analytics.client';
import { dishCta, PHASE_4_FEATURES } from '@/lib/dish-cta';
import { type DishGroup, type DishOption, type DishSize } from '@/lib/dish-detail';
import {
  choiceFromDraft,
  type DishOrderData,
  type DraftProblem,
  myDrafts,
  noteLength,
  MAX_LINE_NOTE_LENGTH,
  orderRequest,
  removableIngredients,
} from '@/lib/dish-order';
import { type DishState } from '@/lib/menu-availability';
import { orderRequestId } from '@/lib/order-request-id';
import { useSeat } from '@/lib/seat';
import { tableOrder, type TableOrderHandle, useTableOrder } from '@/lib/table-order';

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

/** What adding the dish to one's order needs, from the server (P4-T05.b). */
export interface DishOrderProps {
  data: DishOrderData;
  /** The published menu's mode; the table's own mode wins at a table. */
  orderingMode: OrderingMode;
  dishState: DishState;
  /** The dish's name in the reader's language, for "Fattoush added to your order". */
  dishName: string;
  restaurantId: string;
  apiUrl: string;
  /** The draft being changed (`?item=` on the sheet's address), else a new line. */
  editItemId: string | null;
}

interface Ordering {
  props: DishOrderProps;
  handle: TableOrderHandle;
  /** One's own draft the sheet changes; absent when it adds a new line. */
  draftId: string | null;
}

/**
 * The sizes and options of a dish, and its price with what the diner has chosen (UX §6.3,
 * ADR-052). Plain radio buttons and check boxes in fieldsets, server-rendered with the starting
 * choices, so they work and read well with no JavaScript; with it, the price follows each choice
 * and is announced.
 *
 * A diner joined at a table where diners order (P4-T05.b, `dishCta` → add) also gets "Leave
 * out", the note, the quantity and **Add to my order · $13.00**; opened from one of their own
 * drafts (`?item=`), the sheet starts from that line and saves it instead. The line is checked on
 * the phone with the same rule as the API (`validateOrderLine`) before it is sent, so a mistake is
 * shown at once with no round trip, and the table's page (`tableOrder`) sends it.
 *
 * `children` (the allergen section) sit between the options and the price, which stays at the
 * bottom of the sheet as its sticky last line. `action` (the bottom button, `DishCtaButton`) goes
 * under the price in that line, or last when the dish has no choices (it then brings its own).
 */
export function DishChoices(props: DishChoicesProps) {
  const { seat, orderingMode: tableMode } = useSeat();
  const { handle } = useTableOrder();
  const order = props.order;
  const joined = seat.kind === 'table' && seat.joined;
  const draft =
    order?.editItemId && joined
      ? myDrafts(handle?.state ?? null).find((item) => item.id === order.editItemId)
      : undefined;
  const cta = order
    ? dishCta({
        orderingMode: tableMode ?? order.orderingMode,
        seat,
        dishState: order.dishState,
        features: PHASE_4_FEATURES,
      })
    : null;
  const adds = Boolean(order && handle && (draft || cta?.kind === 'add'));
  // The bill was asked for: nothing is added or changed until staff open the table again (ADR-070).
  const asked = adds && handle?.state?.session.status === 'bill_requested';
  const ordering: Ordering | null =
    order && handle && adds && !asked ? { props: order, handle, draftId: draft?.id ?? null } : null;
  const initial = draft ? choiceFromDraft(draft) : null;
  return (
    <DishChoicesForm
      // A draft that arrives after the sheet opened starts the sheet again from that line.
      key={draft ? draft.id : 'new'}
      {...props}
      initial={
        initial ? { variantId: initial.variantId, optionIds: initial.optionIds } : props.initial
      }
      startQuantity={initial?.quantity ?? 1}
      startRemoved={initial?.removedIngredientIds ?? []}
      startNote={initial?.note ?? ''}
      ordering={ordering}
      action={asked ? <BillAsked /> : props.action}
    />
  );
}

/** In place of **Add to my order** once the table asked for the bill (P5-T02.b). */
function BillAsked() {
  const { problems } = useDishOrderText();
  return (
    <p className="text-small text-muted" data-testid="dish-bill-asked">
      {problems.SESSION_NOT_OPEN}
    </p>
  );
}

export interface DishChoicesProps {
  dishId: string;
  selectable: SelectableDish;
  sizes: DishSize[];
  groups: DishGroup[];
  initial: DishSelection;
  currency: CurrencyDisplay;
  lbpRate: number | null;
  locale: Locale;
  text: DishChoicesText;
  /** Adding the dish to one's order; absent where nobody orders from the sheet. */
  order?: DishOrderProps;
  children?: ReactNode;
  action?: ReactNode;
}

function DishChoicesForm({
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
  ordering,
  startQuantity,
  startRemoved,
  startNote,
}: DishChoicesProps & {
  ordering: Ordering | null;
  startQuantity: number;
  startRemoved: readonly string[];
  startNote: string;
}) {
  const router = useRouter();
  const orderText = useDishOrderText();
  const [selection, setSelection] = useState(initial);
  const [quantity, setQuantity] = useState(startQuantity);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set(startRemoved));
  const [note, setNote] = useState(startNote);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  // The same add sent again (a retry) keeps its key, so it stays one line (E12).
  const sent = useRef<{ body: string; key: string } | null>(null);
  const chosen = new Set(selection.optionIds);
  const hasChoices = sizes.length > 0 || groups.length > 0;
  const unitPrice = selectionPrice(selectable, selection);
  const price = formatPrice(unitPrice * (ordering ? quantity : 1), currency, lbpRate, locale);
  const order = ordering?.props;
  const leaveOut = order
    ? removableIngredients(order.data.menu, dishId, locale, order.data.defaultLocale)
    : [];
  const noteTooLong = noteLength(note) > MAX_LINE_NOTE_LENGTH;

  const changed =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setProblem(null);
    };
  const choose = changed(setSelection);

  const submit = async () => {
    if (!ordering || !order || busy) return;
    const request = orderRequest(dishId, {
      variantId: selection.variantId,
      optionIds: selection.optionIds,
      quantity,
      removedIngredientIds: [...removed],
      note,
    });
    const session = ordering.handle.state?.session;
    if (!session) {
      setProblem('FAILED');
      return;
    }
    const checked = validateOrderLine(
      {
        sessionStatus: session.status,
        orderingMode: session.orderingMode,
        actor: 'diner',
        menu: order.data.menu,
        unavailableItemIds: new Set(order.data.unavailableItemIds),
        unavailableOptionIds: new Set(order.data.unavailableOptionIds),
        at: new Date(),
      },
      request,
    );
    if (!checked.ok) {
      setProblem(checked.code);
      return;
    }
    setBusy(true);
    setProblem(null);
    let answer;
    if (ordering.draftId) {
      answer = await ordering.handle.edit(ordering.draftId, request, checked.line);
    } else {
      const body = JSON.stringify(request);
      if (sent.current?.body !== body) sent.current = { body, key: orderRequestId() };
      answer = await ordering.handle.add(request, checked.line, sent.current.key);
    }
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem);
      return;
    }
    sent.current = null;
    if (!ordering.draftId) {
      menuEvents(order.apiUrl).track(order.restaurantId, { type: 'add_to_cart', dishId }, locale);
    }
    tableOrder.announce(ordering.draftId ? 'saved' : 'added', order.dishName);
    // Back to the table's menu, where the line now shows under "My order".
    router.back();
  };

  const orderBar =
    ordering && order ? (
      <div className="flex flex-col gap-2" data-testid="dish-cta" data-cta="add">
        {problem ? (
          <p
            role="alert"
            className="text-caption font-semibold text-danger-text"
            data-testid="dish-order-problem"
            data-problem={problem}
          >
            {orderText.problems[problem]}
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <QuantityStepper quantity={quantity} onChange={changed(setQuantity)} text={orderText} />
          <Button
            type="button"
            className="min-w-0 flex-1"
            disabled={busy}
            data-testid="dish-add"
            onClick={() => void submit()}
          >
            {busy
              ? ordering.draftId
                ? orderText.saving
                : orderText.adding
              : ordering.draftId
                ? orderText.save(price.primary)
                : orderText.add(price.primary)}
          </Button>
        </div>
      </div>
    ) : null;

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
                  choose({ ...selection, variantId: size.id });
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
                      choose(toggleOption(selectable, selection, current.id, false));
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
                        choose(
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
      {ordering && order ? (
        <>
          <LeaveOut
            dishId={dishId}
            ingredients={leaveOut}
            removed={removed}
            onChange={(ingredientId, out) => {
              const next = new Set(removed);
              if (out) next.add(ingredientId);
              else next.delete(ingredientId);
              setRemoved(next);
              setProblem(null);
            }}
            text={orderText}
          />
          <NoteField
            note={note}
            onChange={changed(setNote)}
            invalid={noteTooLong}
            text={orderText}
          />
        </>
      ) : null}
      {children}
      {hasChoices || orderBar ? (
        <div className="sticky bottom-0 -mx-4 flex flex-col gap-3 border-t border-line bg-surface px-4 py-3">
          <div
            className="flex items-center justify-between gap-3"
            aria-live="polite"
            data-testid="dish-price"
          >
            <span className="text-body font-semibold">{text.price}</span>
            <Price primary={price.primary} secondary={price.secondary} />
          </div>
          {orderBar ?? action}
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
