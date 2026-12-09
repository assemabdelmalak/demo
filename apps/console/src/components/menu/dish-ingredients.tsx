'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  type Control,
  Controller,
  type FieldErrors,
  useFieldArray,
  type UseFormGetValues,
  type UseFormRegister,
  useWatch,
} from 'react-hook-form';

import { type Locale } from '@radd/shared';
import { Button, Checkbox, Field, Input, Label } from '@radd/ui';

import { useFieldMessage } from '@/components/auth/form-messages';
import { type DishForm, type DishInput, MAX_INGREDIENTS, newIngredient } from '@/lib/menu-items';
import { moveInList } from '@/lib/modifier-groups';

/**
 * The Ingredients tab (P2-T06): what is in the dish, in the order diners see it, each named in
 * the menu's languages, shown on the dish page or not, and one a diner may ask to leave out or
 * not. The list is part of what a confirmation of the dish's allergens vouches for.
 */
export function DishIngredients({
  control,
  register,
  errors,
  getValues,
  locales,
  defaultLocale,
}: {
  control: Control<DishForm, unknown, DishInput>;
  register: UseFormRegister<DishForm>;
  errors: FieldErrors<DishForm>;
  getValues: UseFormGetValues<DishForm>;
  locales: readonly Locale[];
  defaultLocale: Locale;
}) {
  const t = useTranslations('menu.dish');
  const message = useFieldMessage();
  const rows = useFieldArray({ control, name: 'ingredients' });
  const listError = message('ingredients', errors.ingredients?.root ?? errors.ingredients);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-small text-muted">{t('ingredientsHint')}</p>
      {listError ? (
        <p role="alert" className="text-caption font-semibold text-danger-text">
          {listError}
        </p>
      ) : null}
      {rows.fields.length === 0 ? (
        <p className="text-small">{t('noIngredients')}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {rows.fields.map((row, index) => (
            <li key={row.id}>
              <IngredientFields
                index={index}
                count={rows.fields.length}
                control={control}
                register={register}
                errors={errors}
                locales={locales}
                defaultLocale={defaultLocale}
                onMove={(offset) => {
                  rows.replace(moveInList(getValues('ingredients'), index, offset));
                }}
                onRemove={() => {
                  rows.remove(index);
                }}
              />
            </li>
          ))}
        </ol>
      )}
      {rows.fields.length < MAX_INGREDIENTS ? (
        <Button
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => {
            rows.append(newIngredient());
          }}
        >
          <Plus aria-hidden="true" />
          {t('addIngredient')}
        </Button>
      ) : null}
    </div>
  );
}

function IngredientFields({
  index,
  count,
  control,
  register,
  errors,
  locales,
  defaultLocale,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  control: Control<DishForm, unknown, DishInput>;
  register: UseFormRegister<DishForm>;
  errors: FieldErrors<DishForm>;
  locales: readonly Locale[];
  defaultLocale: Locale;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('menu.dish');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const id = useId();
  const name = useWatch({ control, name: `ingredients.${index}.name.${defaultLocale}` });
  const rowErrors = errors.ingredients?.[index];
  const number = index + 1;
  const label = name.trim() || t('ingredient', { number });

  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-border p-3">
      <legend className="px-1 text-small font-semibold">{t('ingredient', { number })}</legend>
      {locales.map((language) => (
        <Field
          key={language}
          label={t('ingredientName', { language: tLanguage(language) })}
          required={language === defaultLocale}
          error={message('ingredientName', rowErrors?.name?.[language])}
        >
          {(wiring) => (
            <Input
              {...wiring}
              lang={language}
              dir={language === 'ar' ? 'rtl' : 'ltr'}
              autoComplete="off"
              {...register(`ingredients.${index}.name.${language}`)}
            />
          )}
        </Field>
      ))}
      <Controller
        control={control}
        name={`ingredients.${index}.isKey`}
        render={({ field }) => (
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id={`${id}-key`}
              ref={field.ref}
              checked={field.value}
              onCheckedChange={(checked) => {
                field.onChange(checked === true);
              }}
            />
            <Label htmlFor={`${id}-key`}>{t('isKey')}</Label>
          </div>
        )}
      />
      <Controller
        control={control}
        name={`ingredients.${index}.isRemovable`}
        render={({ field }) => (
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id={`${id}-removable`}
              ref={field.ref}
              checked={field.value}
              onCheckedChange={(checked) => {
                field.onChange(checked === true);
              }}
            />
            <Label htmlFor={`${id}-removable`}>{t('isRemovable')}</Label>
          </div>
        )}
      />
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('moveUp', { name: label })}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={index === 0}
          onClick={() => {
            if (index > 0) onMove(-1);
          }}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('moveDown', { name: label })}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={index === count - 1}
          onClick={() => {
            if (index < count - 1) onMove(1);
          }}
        >
          <ArrowDown aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="ms-auto text-danger-text"
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
          {t('removeIngredient', { number })}
        </Button>
      </div>
    </fieldset>
  );
}
