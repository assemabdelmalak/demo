'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  type Control,
  Controller,
  type FieldErrors,
  useFieldArray,
  type UseFormRegister,
} from 'react-hook-form';

import { Button, Chip, Field, Input } from '@radd/ui';

import { useFieldMessage } from '@/components/auth/form-messages';
import {
  MAX_SCHEDULE_WINDOWS,
  newScheduleWindow,
  type ScheduleWindowForm,
  toggleDay,
  WEEK,
  weekdayName,
} from '@/lib/menu-categories';

/** Every form with a schedule (a category's, a dish's) keeps its windows under `windows`. */
interface ScheduleForm {
  windows: ScheduleWindowForm[];
}

/**
 * The times a category is offered (P2-T03): one or more windows, each some days of the week and
 * a start and end time. An end before the start runs past midnight, as opening hours do.
 */
export function ScheduleEditor<F extends ScheduleForm, O>(props: {
  control: Control<F, unknown, O>;
  register: UseFormRegister<F>;
  errors: FieldErrors<F>;
}) {
  // The form's other fields do not matter here, and react-hook-form's types are invariant in
  // the form, so each form with `windows` is seen as just that.
  const { control, register, errors } = props as unknown as {
    control: Control<ScheduleForm>;
    register: UseFormRegister<ScheduleForm>;
    errors: FieldErrors<ScheduleForm>;
  };
  const t = useTranslations('menu.schedule');
  const tDays = useTranslations('settings.days');
  const locale = useLocale();
  const message = useFieldMessage();
  const rows = useFieldArray({ control, name: 'windows' });
  const listError = message('schedule', errors.windows?.root ?? errors.windows);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-caption text-muted">{t('hint')}</p>
      {listError ? (
        <p role="alert" className="text-caption font-semibold text-danger-text">
          {listError}
        </p>
      ) : null}
      <ol className="flex flex-col gap-3">
        {rows.fields.map((row, index) => (
          <li key={row.id}>
            <WindowFields
              index={index}
              control={control}
              register={register}
              errors={errors}
              dayLabel={(day) => tDays(String(day))}
              dayShort={(day) => weekdayName(locale, day, 'short')}
              onRemove={() => {
                rows.remove(index);
              }}
            />
          </li>
        ))}
      </ol>
      {rows.fields.length < MAX_SCHEDULE_WINDOWS ? (
        <Button
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => {
            rows.append(newScheduleWindow());
          }}
        >
          <Plus aria-hidden="true" />
          {t('add')}
        </Button>
      ) : null}
    </div>
  );
}

function WindowFields({
  index,
  control,
  register,
  errors,
  dayLabel,
  dayShort,
  onRemove,
}: {
  index: number;
  control: Control<ScheduleForm>;
  register: UseFormRegister<ScheduleForm>;
  errors: FieldErrors<ScheduleForm>;
  dayLabel: (day: number) => string;
  dayShort: (day: number) => string;
  onRemove: () => void;
}) {
  const t = useTranslations('menu.schedule');
  const message = useFieldMessage();
  const id = useId();
  const rowErrors = errors.windows?.[index];
  const daysError = message('scheduleDays', rowErrors?.days);
  const number = index + 1;

  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-border p-3">
      <legend className="px-1 text-small font-semibold">{t('window', { number })}</legend>
      <Controller
        control={control}
        name={`windows.${index}.days`}
        render={({ field }) => (
          <div
            role="group"
            aria-labelledby={`${id}-days`}
            {...(daysError ? { 'aria-describedby': `${id}-days-error` } : {})}
            className="flex flex-col gap-1.5"
          >
            <p id={`${id}-days`} className="text-small font-semibold">
              {t('days')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {WEEK.map((day) => (
                <Chip
                  key={day}
                  selected={field.value.includes(day)}
                  title={dayLabel(day)}
                  className="min-w-11 justify-center px-2"
                  onClick={() => {
                    field.onChange(toggleDay(field.value, day));
                  }}
                  onBlur={field.onBlur}
                >
                  {/* The visible short name is the accessible name too (WCAG 2.5.3). */}
                  {dayShort(day)}
                </Chip>
              ))}
            </div>
            {daysError ? (
              <p id={`${id}-days-error`} className="text-caption font-semibold text-danger-text">
                {daysError}
              </p>
            ) : null}
          </div>
        )}
      />
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('from')} className="w-32" error={message('scheduleTime', rowErrors?.from)}>
          {(wiring) => (
            <Input {...wiring} type="time" dir="ltr" {...register(`windows.${index}.from`)} />
          )}
        </Field>
        <Field label={t('to')} className="w-32" error={message('scheduleEnd', rowErrors?.to)}>
          {(wiring) => (
            <Input {...wiring} type="time" dir="ltr" {...register(`windows.${index}.to`)} />
          )}
        </Field>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('remove', { number })}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </fieldset>
  );
}
