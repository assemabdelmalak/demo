'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  type Currency,
  defaultSelection,
  type DishSelection,
  formatMoney,
  optionGroupRule,
  toggleOption,
} from '@radd/shared';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Field,
  Input,
  Label,
  useToast,
} from '@radd/ui';

import { useStaffAdd, useStaffMenu } from './use-table-api';

import { useFloorFailure } from '@/components/floor/use-floor-failure';
import { localized } from '@/lib/floor';
import { parseWholeNumber } from '@/lib/numbers';
import {
  type DetailPerson,
  pickerCategories,
  pickerCheck,
  pickerChoices,
  type PickerChoices,
  type StaffMenu,
} from '@/lib/table-detail';

const MAX_QUANTITY = 20;
const MAX_NOTE = 140;

export interface AddDishDialogProps {
  /** Whom the dish is for; null when closed. */
  person: DetailPerson | null;
  sessionId: string;
  restaurantId: string;
  currency: Currency;
  pinSession: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

/**
 * Staff add a dish for someone at the table (P4-T09.b, GROUP_ORDERING §5.1): pick it from the
 * published menu, make the choices it needs (checked by the same rules as the diner's phone and
 * the server), and it goes to the kitchen at once.
 */
export function AddDishDialog(props: AddDishDialogProps) {
  const t = useTranslations('floor.detail.add');
  return (
    <Dialog
      open={props.person !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('close')} className="max-h-[90vh] overflow-y-auto">
        {props.person ? (
          <AddDishBody key={props.person.id} {...props} person={props.person} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AddDishBody(props: AddDishDialogProps & { person: DetailPerson }) {
  const t = useTranslations('floor.detail.add');
  const menu = useStaffMenu(props.restaurantId, props.pinSession, true);
  const [dishId, setDishId] = useState<string | null>(null);

  if (menu.isPending) {
    return (
      <>
        <DialogTitle>{t('title', { name: props.person.displayName })}</DialogTitle>
        <p className="text-small text-muted">{t('loading')}</p>
      </>
    );
  }
  if (menu.isError) {
    return (
      <>
        <DialogTitle>{t('title', { name: props.person.displayName })}</DialogTitle>
        <Alert tone="danger">{t('failed')}</Alert>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={props.onClose}>
            {t('cancel')}
          </Button>
        </DialogFooter>
      </>
    );
  }
  return dishId ? (
    <DishChoices
      {...props}
      staffMenu={menu.data}
      dishId={dishId}
      onBack={() => {
        setDishId(null);
      }}
    />
  ) : (
    <DishList {...props} staffMenu={menu.data} onPick={setDishId} />
  );
}

function DishList({
  person,
  staffMenu,
  currency,
  onClose,
  onPick,
}: AddDishDialogProps & {
  person: DetailPerson;
  staffMenu: StaffMenu;
  onPick: (id: string) => void;
}) {
  const t = useTranslations('floor.detail.add');
  const locale = useLocale();
  const [search, setSearch] = useState('');
  const money = (minor: number) => formatMoney(minor, currency, locale === 'ar' ? 'ar' : 'en');
  const categories = pickerCategories(staffMenu, locale, search);

  return (
    <>
      <DialogTitle>{t('title', { name: person.displayName })}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      <Field label={t('search')}>
        {(control) => (
          <Input
            {...control}
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        )}
      </Field>
      {staffMenu.menu === null ? (
        <p className="text-small text-muted">{t('noMenu')}</p>
      ) : categories.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {categories.map((category) => (
            <section key={category.id} aria-label={category.name} className="flex flex-col gap-2">
              <h3 className="text-small font-semibold text-muted">{category.name}</h3>
              <ul className="flex flex-col gap-1">
                {category.dishes.map((dish) => (
                  <li key={dish.id}>
                    <Button
                      type="button"
                      variant="ghost"
                      data-testid="picker-dish"
                      className="w-full justify-between gap-3"
                      aria-disabled={dish.unavailable}
                      onClick={() => {
                        if (!dish.unavailable) onPick(dish.id);
                      }}
                    >
                      <span className="text-start">
                        <bdi>{dish.name}</bdi>
                        {dish.unavailable ? (
                          <span className="ms-2 text-caption text-muted">{t('unavailable')}</span>
                        ) : null}
                      </span>
                      <span className="tabular-nums">{money(dish.price)}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
      </DialogFooter>
    </>
  );
}

function DishChoices(
  props: AddDishDialogProps & {
    person: DetailPerson;
    staffMenu: StaffMenu;
    dishId: string;
    onBack: () => void;
  },
) {
  const locale = useLocale();
  const choices = pickerChoices(props.staffMenu, props.dishId, locale);
  if (!choices) return null;
  return <ChoicesForm {...props} choices={choices} />;
}

function ChoicesForm({
  person,
  sessionId,
  restaurantId,
  currency,
  pinSession,
  staffMenu,
  dishId,
  choices,
  onBack,
  onClose,
  onChanged,
}: AddDishDialogProps & {
  person: DetailPerson;
  staffMenu: StaffMenu;
  dishId: string;
  choices: PickerChoices;
  onBack: () => void;
}) {
  const t = useTranslations('floor.detail.add');
  const tRound = useTranslations('floor.round');
  const tQuantity = useTranslations('floor.quantity');
  const locale = useLocale();
  const { toast } = useToast();
  const add = useStaffAdd(restaurantId, sessionId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [selection, setSelection] = useState<DishSelection>(() =>
    defaultSelection(choices.dish, new Set(staffMenu.unavailable.optionIds)),
  );
  const [removed, setRemoved] = useState<string[]>([]);
  const [quantityText, setQuantityText] = useState('1');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = (minor: number) => formatMoney(minor, currency, locale === 'ar' ? 'ar' : 'en');
  const quantity = parseWholeNumber(quantityText);
  const quantityOk = quantity !== null && quantity >= 1 && quantity <= MAX_QUANTITY;
  const check = pickerCheck(staffMenu, choices, selection, quantityOk ? quantity : 1);
  const dishName = localized(staffMenu.menu?.items[dishId]?.name, locale);

  const submit = async () => {
    if (busy) return;
    setTried(true);
    if (!check.ok || !quantityOk) return;
    setBusy(true);
    setError(null);
    const trimmed = note.trim();
    const result = await add({
      participantId: person.id,
      menuItemId: dishId,
      variantId: selection.variantId,
      quantity,
      optionIds: [...selection.optionIds],
      removedIngredientIds: removed,
      ...(trimmed ? { note: trimmed } : {}),
    });
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { name: dishName, person: person.displayName }), tone: 'success' });
      onClose();
      await onChanged();
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>
        <bdi>{dishName}</bdi>
      </DialogTitle>
      <DialogDescription>{t('title', { name: person.displayName })}</DialogDescription>
      <Button type="button" variant="ghost" className="self-start" onClick={onBack}>
        {t('back')}
      </Button>

      {choices.variants.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-small font-semibold">{t('size')}</legend>
          {choices.variants.map((variant) => {
            const id = `variant-${variant.id}`;
            return (
              <div key={variant.id} className="flex items-center gap-3">
                <input
                  id={id}
                  type="radio"
                  name="variant"
                  className="size-5 accent-primary"
                  checked={selection.variantId === variant.id}
                  onChange={() => {
                    setSelection((current) => ({ ...current, variantId: variant.id }));
                  }}
                />
                <Label htmlFor={id} className="flex flex-1 justify-between gap-2">
                  <bdi>{variant.name}</bdi>
                  <span className="tabular-nums">{money(variant.price)}</span>
                </Label>
              </div>
            );
          })}
        </fieldset>
      ) : null}

      {choices.groups.map((group) => {
        const rule = optionGroupRule(group);
        const needs = tried && check.groupsToFix.includes(group.id);
        return (
          <fieldset
            key={group.id}
            className="flex flex-col gap-2"
            aria-invalid={needs || undefined}
          >
            <legend className="flex w-full justify-between gap-2 text-small font-semibold">
              <bdi>{group.name}</bdi>
              <span className="font-normal text-muted">{t(`rule.${rule.kind}`, rule)}</span>
            </legend>
            {group.options.map((option) => {
              const id = `option-${group.id}-${option.id}`;
              const checked = selection.optionIds.includes(option.id);
              return (
                <div key={option.id} className="flex items-center gap-3">
                  <Checkbox
                    id={id}
                    checked={checked}
                    disabled={option.unavailable && !checked}
                    onCheckedChange={(next) => {
                      setSelection((current) =>
                        toggleOption(choices.dish, current, option.id, next === true),
                      );
                    }}
                  />
                  <Label htmlFor={id} className="flex flex-1 justify-between gap-2">
                    <span>
                      <bdi>{option.name}</bdi>
                      {option.unavailable ? (
                        <span className="ms-2 text-caption text-muted">{t('soldOut')}</span>
                      ) : null}
                    </span>
                    {option.delta > 0 ? (
                      <span className="tabular-nums">+{money(option.delta)}</span>
                    ) : null}
                  </Label>
                </div>
              );
            })}
            {needs ? <p className="text-caption text-danger-text">{t('needsChoice')}</p> : null}
          </fieldset>
        );
      })}

      {choices.removable.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-small font-semibold">{t('without')}</legend>
          {choices.removable.map((ingredient) => {
            const id = `without-${ingredient.id}`;
            return (
              <div key={ingredient.id} className="flex items-center gap-3">
                <Checkbox
                  id={id}
                  checked={removed.includes(ingredient.id)}
                  onCheckedChange={(next) => {
                    setRemoved((current) =>
                      next === true
                        ? [...current, ingredient.id]
                        : current.filter((entry) => entry !== ingredient.id),
                    );
                  }}
                />
                <Label htmlFor={id}>
                  <bdi>{ingredient.name}</bdi>
                </Label>
              </div>
            );
          })}
        </fieldset>
      ) : null}

      <Field
        label={t('quantity')}
        error={tried && !quantityOk ? tQuantity('invalid', { max: MAX_QUANTITY }) : undefined}
      >
        {(control) => (
          <Input
            {...control}
            inputMode="numeric"
            className="w-24"
            value={quantityText}
            onChange={(event) => {
              setQuantityText(event.target.value);
            }}
          />
        )}
      </Field>
      <Field label={t('note')} hint={t('noteHint')}>
        {(control) => (
          <Input
            {...control}
            maxLength={MAX_NOTE}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        )}
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          data-testid="picker-submit"
          aria-disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? tRound('working') : t('submit', { total: money(check.totalMinor) })}
        </Button>
      </DialogFooter>
    </>
  );
}
