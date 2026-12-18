'use client';

import { useTranslations } from 'next-intl';
import { Controller } from 'react-hook-form';

import { ORDERING_MODES } from '@radd/shared';

import { ChoiceField, SectionFooter, SettingsSection, SwitchField } from './settings-section';
import { useSettingsForm } from './use-settings-form';

import { FailureAlert } from '@/components/auth/form-messages';
import {
  type OrderingForm,
  orderingResolver,
  orderingToForm,
  type RestaurantDetail,
} from '@/lib/restaurant-settings';

/**
 * How diners order (GROUP_ORDERING §2). A new restaurant starts as a menu only, with group
 * ordering off, until the owner turns them on here (ADR-066).
 */
export function OrderingSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings.ordering');
  const { form, failure, submit } = useSettingsForm<OrderingForm, OrderingForm>({
    restaurant,
    toForm: orderingToForm,
    resolver: orderingResolver,
    onSaved,
  });
  const {
    control,
    formState: { isSubmitting },
  } = form;

  return (
    <SettingsSection id="ordering" title={t('title')} description={t('description')}>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Controller
          control={control}
          name="orderingMode"
          render={({ field }) => (
            <ChoiceField
              vertical
              label={t('mode')}
              // The chosen mode's consequence, read with the group and updated as it changes.
              hint={t(`modeHints.${field.value}`)}
              value={field.value}
              options={ORDERING_MODES.map((mode) => ({ value: mode, label: t(`modes.${mode}`) }))}
              onValueChange={field.onChange}
            />
          )}
        />
        <Controller
          control={control}
          name="groupOrderingEnabled"
          render={({ field }) => (
            <SwitchField
              label={t('group')}
              hint={t('groupHint')}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        <Controller
          control={control}
          name="lockNewJoinersDefault"
          render={({ field }) => (
            <SwitchField
              label={t('lockJoiners')}
              hint={t('lockJoinersHint')}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        <SectionFooter pending={isSubmitting} />
      </form>
    </SettingsSection>
  );
}
