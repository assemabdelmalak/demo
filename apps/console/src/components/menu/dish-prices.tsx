'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  type Control,
  type FieldErrors,
  useFieldArray,
  type UseFormGetValues,
  type UseFormRegister,
  type UseFormSetValue,
  useWatch,
} from 'react-hook-form';

import { type Currency, type Locale } from '@radd/shared';
import { Button, Field, Input } from '@radd/ui';

import { useFieldMessage } from '@/components/auth/form-messages';
import { ChoiceField } from '@/components/settings/settings-section';
import {
  chooseDefaultVariant,
  type DishForm,
  type DishInput,
  MAX_VARIANTS,
  newVariant,
  removeVariant,
  switchPricing,
} from '@/lib/menu-items';

/**
 * The Prices tab (P2-T04.b): one price, or sizes (portions, sizes, half and whole) each with its
 * own name and price, one of them the default a diner starts from. Prices are typed as on the
 * menu, in Western or Arabic digits; the restaurant's currency is the only one.
 */
export function DishPrices({
  control,
  register,
  errors,
  getValues,
  setValue,
  locales,
  defaultLocale,
  currency,
}: {
  control: Control<DishForm, unknown, DishInput>;
  register: UseFormRegister<DishForm>;
  errors: FieldErrors<DishForm>;
  getValues: UseFormGetValues<DishForm>;
  setValue: UseFormSetValue<DishForm>;
  /** The languages to name sizes in. */
  locales: readonly Locale[];
  defaultLocale: Locale;
  currency: Currency;
}) {
  const t = useTranslations('menu.dish');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const id = useId();
  const rows = useFieldArray({ control, name: 'variants' });
  const [hasSizes, variants, itemTags] = useWatch({
    control,
    name: ['hasSizes', 'variants', 'itemTags'],
  });
  const free = itemTags.includes('free');
  const dirty = { shouldDirty: true, shouldValidate: false } as const;
  const priceHint = free ? t('freeHint') : t(`priceHint.${currency}`);

  const choosePricing = (sizes: boolean) => {
    const change = switchPricing(getValues(), sizes);
    if (change.variants) rows.replace(change.variants);
    if (change.price !== undefined) setValue('price', change.price, dirty);
    setValue('hasSizes', sizes, dirty);
  };

  const setDefaults = (next: readonly { isDefault: boolean }[]) => {
    next.forEach((variant, index) => {
      setValue(`variants.${index}.isDefault`, variant.isDefault, dirty);
    });
  };

  const listError = message('sizes', errors.variants?.root ?? errors.variants);

  return (
    <div className="flex flex-col gap-5">
      <ChoiceField
        label={t('pricing')}
        value={hasSizes ? 'sizes' : 'one'}
        options={[
          { value: 'one', label: t('onePrice') },
          { value: 'sizes', label: t('sizesOption') },
        ]}
        vertical
        onValueChange={(value) => {
          choosePricing(value === 'sizes');
        }}
      />
      {hasSizes ? (
        <div className="flex flex-col gap-3">
          <p className="text-caption text-muted">{t('sizesHint')}</p>
          {listError ? (
            <p role="alert" className="text-caption font-semibold text-danger-text">
              {listError}
            </p>
          ) : null}
          <ol className="flex flex-col gap-3">
            {rows.fields.map((row, index) => {
              const rowErrors = errors.variants?.[index];
              const number = index + 1;
              return (
                <li key={row.id}>
                  <fieldset className="flex flex-col gap-3 rounded-card border border-border p-3">
                    <legend className="px-1 text-small font-semibold">
                      {t('size', { number })}
                    </legend>
                    {locales.map((locale) => (
                      <Field
                        key={locale}
                        label={t('sizeName', { language: tLanguage(locale) })}
                        required={locale === defaultLocale}
                        error={message('sizeName', rowErrors?.name?.[locale])}
                      >
                        {(wiring) => (
                          <Input
                            {...wiring}
                            lang={locale}
                            dir={locale === 'ar' ? 'rtl' : 'ltr'}
                            autoComplete="off"
                            {...register(`variants.${index}.name.${locale}`)}
                          />
                        )}
                      </Field>
                    ))}
                    <Field
                      label={t('price', { currency })}
                      hint={priceHint}
                      required={!free}
                      error={message('price', rowErrors?.price)}
                    >
                      {(wiring) => (
                        <Input
                          {...wiring}
                          dir="ltr"
                          inputMode="decimal"
                          autoComplete="off"
                          {...register(`variants.${index}.price`)}
                        />
                      )}
                    </Field>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex min-h-11 items-center gap-2 text-small">
                        <input
                          type="radio"
                          name={`${id}-default`}
                          className="size-5 accent-primary"
                          checked={variants[index]?.isDefault ?? false}
                          onChange={() => {
                            setDefaults(chooseDefaultVariant(getValues('variants'), index));
                          }}
                        />
                        {t('defaultSize')}
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        className="text-danger-text"
                        onClick={() => {
                          const next = removeVariant(getValues('variants'), index);
                          rows.remove(index);
                          setDefaults(next);
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                        {t('removeSize', { number })}
                      </Button>
                    </div>
                  </fieldset>
                </li>
              );
            })}
          </ol>
          {rows.fields.length < MAX_VARIANTS ? (
            <Button
              type="button"
              variant="secondary"
              className="self-start"
              onClick={() => {
                rows.append(newVariant('', rows.fields.length === 0));
              }}
            >
              <Plus aria-hidden="true" />
              {t('addSize')}
            </Button>
          ) : null}
        </div>
      ) : (
        <Field
          label={t('price', { currency })}
          hint={priceHint}
          required={!free}
          error={message('price', errors.price)}
        >
          {(wiring) => (
            <Input
              {...wiring}
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              className="sm:max-w-48"
              {...register('price')}
            />
          )}
        </Field>
      )}
    </div>
  );
}
