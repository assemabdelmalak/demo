'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Controller, useFieldArray } from 'react-hook-form';

import { type OpeningHours } from '@radd/shared';
import {
  Button,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@radd/ui';

import { SectionFooter, SettingsSection } from './settings-section';
import { useSettingsForm } from './use-settings-form';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import {
  nextOpeningHoursSlot,
  type OpeningHoursForm,
  openingHoursResolver,
  openingHoursToForm,
  type RestaurantDetail,
} from '@/lib/restaurant-settings';

/** Monday first, as Lebanese menus list the week; the stored day numbers stay 0 = Sunday. */
const WEEK = ['1', '2', '3', '4', '5', '6', '0'] as const;

/** At most four times a day, seven days (`MAX_OPENING_HOURS`). */
const MAX_ROWS = 28;

export function OpeningHoursSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings.hours');
  const tDays = useTranslations('settings.days');
  const message = useFieldMessage();
  const { form, failure, submit } = useSettingsForm<
    OpeningHoursForm,
    { openingHours: OpeningHours }
  >({
    restaurant,
    toForm: openingHoursToForm,
    resolver: openingHoursResolver,
    onSaved,
  });
  const {
    control,
    register,
    getValues,
    formState: { errors, isSubmitting },
  } = form;
  const rows = useFieldArray({ control, name: 'openingHours' });

  return (
    <SettingsSection id="hours" title={t('title')} description={t('hint')}>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        {rows.fields.length === 0 ? <p className="text-small text-muted">{t('empty')}</p> : null}
        <ol className="flex flex-col gap-4">
          {rows.fields.map((row, index) => {
            const rowError = errors.openingHours?.[index];
            // An overlap is the row's own error; a bad time belongs to its field.
            const overlap = rowError?.type ? message('openingHours', rowError) : undefined;
            const errorId = `hours-${row.id}-error`;
            return (
              <li key={row.id}>
                <fieldset
                  className="flex flex-wrap items-end gap-2 border-b border-border pb-4"
                  {...(overlap ? { 'aria-describedby': errorId } : {})}
                >
                  <legend className="sr-only">{t('row', { number: index + 1 })}</legend>
                  <Field label={t('day')} className="min-w-40 flex-1">
                    {(wiring) => (
                      <Controller
                        control={control}
                        name={`openingHours.${index}.day`}
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                              <SelectValue>{tDays(field.value)}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {WEEK.map((day) => (
                                <SelectItem key={day} value={day}>
                                  {tDays(day)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                    )}
                  </Field>
                  <Field
                    label={t('open')}
                    className="w-28"
                    error={message('openingHours', rowError?.open)}
                  >
                    {(wiring) => (
                      <Input
                        {...wiring}
                        type="time"
                        dir="ltr"
                        {...register(`openingHours.${index}.open`)}
                      />
                    )}
                  </Field>
                  <Field
                    label={t('close')}
                    className="w-28"
                    error={message('openingHoursClose', rowError?.close)}
                  >
                    {(wiring) => (
                      <Input
                        {...wiring}
                        type="time"
                        dir="ltr"
                        {...register(`openingHours.${index}.close`)}
                      />
                    )}
                  </Field>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('remove', { number: index + 1 })}
                    onClick={() => {
                      rows.remove(index);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                  {overlap ? (
                    <p
                      id={errorId}
                      className="basis-full text-caption font-semibold text-danger-text"
                    >
                      {overlap}
                    </p>
                  ) : null}
                </fieldset>
              </li>
            );
          })}
        </ol>
        {rows.fields.length < MAX_ROWS ? (
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            onClick={() => {
              rows.append(nextOpeningHoursSlot(getValues('openingHours')));
            }}
          >
            <Plus aria-hidden="true" />
            {t('add')}
          </Button>
        ) : null}
        <SectionFooter pending={isSubmitting} />
      </form>
    </SettingsSection>
  );
}
