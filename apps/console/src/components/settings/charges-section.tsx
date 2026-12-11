'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Controller } from 'react-hook-form';

import { CURRENCIES, LBP_ROUNDING_STEPS, LOCALES } from '@radd/shared';
import {
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@radd/ui';

import { ChoiceField, SectionFooter, SettingsSection, SwitchField } from './settings-section';
import { useSettingsForm } from './use-settings-form';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { formatNumber } from '@/lib/numbers';
import {
  type ChargesForm,
  type ChargesInput,
  chargesPath,
  chargesResolver,
  chargesToForm,
  type RestaurantDetail,
} from '@/lib/restaurant-settings';

export function ChargesSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings.charges');
  const tCurrency = useTranslations('currency');
  const tLanguage = useTranslations('contentLanguage');
  const locale = useLocale();
  const message = useFieldMessage();
  const { form, failure, submit } = useSettingsForm<ChargesForm, ChargesInput>({
    restaurant,
    toForm: chargesToForm,
    resolver: chargesResolver,
    onSaved,
    mapPath: chargesPath,
  });
  const {
    control,
    register,
    formState: { errors, isSubmitting },
  } = form;
  const stepLabel = (step: string) =>
    step === '0'
      ? t('roundingNone')
      : t('roundingStep', { step: formatNumber(Number(step), locale) });
  const labelLocales = LOCALES.filter((value) => restaurant.enabledLocales.includes(value));

  return (
    <SettingsSection id="charges" title={t('title')} description={t('description')}>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Controller
          control={control}
          name="baseCurrency"
          render={({ field }) => (
            <ChoiceField
              label={t('baseCurrency')}
              value={field.value}
              options={CURRENCIES.map((currency) => ({
                value: currency,
                label: tCurrency(currency),
              }))}
              onValueChange={field.onChange}
            />
          )}
        />
        <Controller
          control={control}
          name="showSecondaryCurrency"
          render={({ field }) => (
            <SwitchField
              label={t('showSecondary')}
              hint={t('showSecondaryHint')}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('rounding')}>
            {(wiring) => (
              <Controller
                control={control}
                name="lbpRoundingStep"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                      <SelectValue>{stepLabel(field.value)}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {LBP_ROUNDING_STEPS.map((step) => (
                        <SelectItem key={step} value={String(step)}>
                          {stepLabel(String(step))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Controller
            control={control}
            name="lbpRoundingMode"
            render={({ field }) => (
              <ChoiceField
                label={t('roundingMode')}
                value={field.value}
                options={[
                  { value: 'nearest', label: t('roundingNearest') },
                  { value: 'up', label: t('roundingUp') },
                ]}
                onValueChange={field.onChange}
              />
            )}
          />
        </div>
        <Field label={t('tax')} hint={t('taxHint')} error={message('percent', errors.taxRate)}>
          {(wiring) => (
            <Input
              {...wiring}
              inputMode="decimal"
              dir="ltr"
              className="max-w-40"
              {...register('taxRate')}
            />
          )}
        </Field>
        <Controller
          control={control}
          name="taxInclusive"
          render={({ field }) => (
            <SwitchField
              label={t('taxInclusive')}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        <Controller
          control={control}
          name="taxAppliesToService"
          render={({ field }) => (
            <SwitchField
              label={t('taxOnService')}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        <Field
          label={t('service')}
          hint={t('serviceHint')}
          error={message('percent', errors.serviceCharge)}
        >
          {(wiring) => (
            <Input
              {...wiring}
              inputMode="decimal"
              dir="ltr"
              className="max-w-40"
              {...register('serviceCharge')}
            />
          )}
        </Field>
        {labelLocales.map((value) => (
          <Field
            key={value}
            label={t('serviceLabel', { language: tLanguage(value) })}
            hint={value === labelLocales[0] ? t('serviceLabelHint') : undefined}
            error={message('serviceChargeLabel', errors.serviceChargeLabel?.[value])}
          >
            {(wiring) => (
              <Input
                {...wiring}
                lang={value}
                dir={value === 'ar' ? 'rtl' : 'ltr'}
                {...register(`serviceChargeLabel.${value}`)}
              />
            )}
          </Field>
        ))}
        <SectionFooter pending={isSubmitting} />
      </form>
    </SettingsSection>
  );
}
