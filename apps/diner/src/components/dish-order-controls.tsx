'use client';

import { useTranslations } from 'next-intl';

import { Button, Field, Textarea } from '@radd/ui';

import {
  DRAFT_PROBLEMS,
  MAX_LINE_NOTE_LENGTH,
  MAX_LINE_QUANTITY,
  noteLength,
  type RemovableIngredient,
  stepQuantity,
} from '@/lib/dish-order';

/** The words the dish sheet's ordering parts show, in the reader's language (P4-T05.b). */
export interface DishOrderText {
  /** "Add to my order · {price}" with the price filled in by the sheet. */
  add: (price: string) => string;
  save: (price: string) => string;
  adding: string;
  saving: string;
  quantity: string;
  less: string;
  more: string;
  leaveOut: string;
  /** "No {name}". */
  without: (name: string) => string;
  note: string;
  noteHint: (used: number) => string;
  /** Why the line was not added, by problem code. */
  problems: Record<string, string>;
}

/** The sheet's ordering words, from the catalogue every page already sends (`menu.order`). */
export function useDishOrderText(): DishOrderText {
  const t = useTranslations('menu.order');
  return {
    add: (price) => t('add', { price }),
    save: (price) => t('save', { price }),
    adding: t('adding'),
    saving: t('saving'),
    quantity: t('quantity'),
    less: t('less'),
    more: t('more'),
    leaveOut: t('leaveOut'),
    without: (name) => t('without', { name }),
    note: t('note'),
    noteHint: (used) => t('noteHint', { used: String(used), max: String(MAX_LINE_NOTE_LENGTH) }),
    problems: Object.fromEntries(
      DRAFT_PROBLEMS.map((code) => [
        code,
        t(`problem.${code}`, {
          max: String(code === 'QTY_RANGE' ? MAX_LINE_QUANTITY : MAX_LINE_NOTE_LENGTH),
        }),
      ]),
    ),
  };
}

const rowClass = 'flex min-h-11 cursor-pointer items-center gap-3 py-1';
const inputClass = 'size-5 shrink-0 accent-primary';

/** "Leave out": a box for each ingredient the restaurant lets diners leave out ("No onions"). */
export function LeaveOut({
  dishId,
  ingredients,
  removed,
  onChange,
  text,
}: {
  dishId: string;
  ingredients: readonly RemovableIngredient[];
  removed: ReadonlySet<string>;
  onChange: (ingredientId: string, leaveOut: boolean) => void;
  text: DishOrderText;
}) {
  if (ingredients.length === 0) return null;
  return (
    <fieldset className="flex flex-col" data-testid="dish-leave-out">
      <legend className="mb-1 text-body font-semibold">{text.leaveOut}</legend>
      {ingredients.map((ingredient) => (
        <label key={ingredient.id} className={rowClass}>
          <input
            type="checkbox"
            name={`leave-out-${dishId}`}
            value={ingredient.id}
            className={inputClass}
            checked={removed.has(ingredient.id)}
            onChange={(event) => {
              onChange(ingredient.id, event.target.checked);
            }}
          />
          <span className="min-w-0 flex-1">{text.without(ingredient.name)}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** The note for the kitchen (UX §6.3): up to 140 characters, with the count under it. */
export function NoteField({
  note,
  onChange,
  invalid,
  text,
}: {
  note: string;
  onChange: (note: string) => void;
  invalid: boolean;
  text: DishOrderText;
}) {
  return (
    <Field
      label={text.note}
      hint={text.noteHint(noteLength(note))}
      error={invalid ? text.problems.NOTE_TOO_LONG : undefined}
    >
      {(control) => (
        <Textarea
          {...control}
          name="note"
          rows={2}
          className="min-h-16"
          maxLength={MAX_LINE_NOTE_LENGTH}
          value={note}
          data-testid="dish-note"
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
    </Field>
  );
}

/** "− 2 +": how many of the line, 1 to 20; the number is announced as it changes. */
export function QuantityStepper({
  quantity,
  onChange,
  text,
}: {
  quantity: number;
  onChange: (quantity: number) => void;
  text: DishOrderText;
}) {
  return (
    <div
      role="group"
      aria-label={text.quantity}
      className="flex shrink-0 items-center gap-1"
      data-testid="dish-quantity"
    >
      <Button
        type="button"
        size="icon"
        variant="secondary"
        aria-label={text.less}
        disabled={quantity <= 1}
        onClick={() => {
          onChange(stepQuantity(quantity, -1));
        }}
      >
        <span aria-hidden>−</span>
      </Button>
      <output
        className="min-w-8 text-center text-body font-semibold tabular-nums"
        aria-live="polite"
        data-testid="dish-quantity-value"
      >
        {quantity}
      </output>
      <Button
        type="button"
        size="icon"
        variant="secondary"
        aria-label={text.more}
        disabled={quantity >= MAX_LINE_QUANTITY}
        onClick={() => {
          onChange(stepQuantity(quantity, 1));
        }}
      >
        <span aria-hidden>+</span>
      </Button>
    </div>
  );
}
