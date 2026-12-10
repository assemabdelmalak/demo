'use client';

import { Trash2, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Controller, type Path, useForm } from 'react-hook-form';

import { type CreateDiningTable, shortTableUrl } from '@radd/shared';
import {
  Button,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  useToast,
} from '@radd/ui';

import { type TablesRestaurant } from './area-dialogs';
import { useCreateTable, useUpdateTable } from './use-tables-api';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { SwitchField } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import {
  useGuardedClose,
  useReportChanges,
  useUnsavedChanges,
} from '@/components/unsaved/unsaved-changes';
import { type Failure, isCode } from '@/lib/auth-errors';
import { localizedName } from '@/lib/menu-categories';
import { serverFieldErrors } from '@/lib/restaurant-settings';
import {
  type DiningArea,
  type DiningTable,
  type TableForm,
  tablePatch,
  tableResolver,
  tableToForm,
} from '@/lib/tables';

/** Radix Select keeps an empty value for "nothing chosen", so "no area" has its own. */
const NO_AREA = 'none';

/**
 * Adds a table or edits one (P2-T10.b): its label, seats, area and whether it takes diners. The
 * form mounts fresh each time the sheet opens, so it always starts from the table as it is now.
 */
export function TableSheet({
  target,
  areas,
  restaurant,
  dinerPublicUrl,
  onClose,
  onSaved,
  onDelete,
  onGone,
}: {
  /** The table to edit, or `table: null` with the area to add one to; null when closed. */
  target: { table: DiningTable | null; areaId: string | null } | null;
  areas: readonly DiningArea[];
  restaurant: TablesRestaurant;
  dinerPublicUrl: string;
  onClose: () => void;
  onSaved: (table: DiningTable) => void;
  onDelete: (table: DiningTable) => void;
  /** The table changed under the owner (deleted, or a session opened): the page reloads. */
  onGone: () => Promise<void>;
}) {
  const t = useTranslations('tables.sheet');
  const guard = useGuardedClose(onClose);
  return (
    <Sheet
      open={target !== null}
      onOpenChange={(next) => {
        if (!next) guard.requestClose();
      }}
    >
      <SheetContent side="end" className="w-[min(28rem,100vw)]">
        <div className="flex items-start justify-between gap-2">
          <SheetTitle>{target?.table ? t('editTitle') : t('newTitle')}</SheetTitle>
          {/* At phone width the sheet covers the page, so there is no backdrop to tap. */}
          <SheetClose asChild>
            <Button type="button" variant="ghost" size="icon" aria-label={t('close')}>
              <X aria-hidden="true" />
            </Button>
          </SheetClose>
        </div>
        <SheetDescription>{t('hint')}</SheetDescription>
        {target ? (
          <TableFormBody
            key={target.table?.id ?? 'new'}
            table={target.table}
            areaId={target.areaId}
            areas={areas}
            restaurant={restaurant}
            dinerPublicUrl={dinerPublicUrl}
            onSaved={onSaved}
            onDelete={onDelete}
            onGone={onGone}
            onDirtyChange={guard.setDirty}
          />
        ) : null}
      </SheetContent>
      {guard.dialog}
    </Sheet>
  );
}

function TableFormBody({
  table,
  areaId,
  areas,
  restaurant,
  dinerPublicUrl,
  onSaved,
  onDelete,
  onGone,
  onDirtyChange,
}: {
  table: DiningTable | null;
  areaId: string | null;
  areas: readonly DiningArea[];
  restaurant: TablesRestaurant;
  dinerPublicUrl: string;
  onSaved: (table: DiningTable) => void;
  onDelete: (table: DiningTable) => void;
  onGone: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useTranslations('tables.sheet');
  const locale = useLocale();
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const create = useCreateTable(restaurant.id);
  const update = useUpdateTable(restaurant.id);
  const [failure, setFailure] = useState<Failure | null>(null);
  const initial = useMemo(() => tableToForm(table, areaId), [table, areaId]);
  const form = useForm<TableForm, unknown, CreateDiningTable>({
    resolver: tableResolver,
    defaultValues: initial,
  });
  const {
    control,
    register,
    formState: { errors, isSubmitting, isDirty },
  } = form;
  useUnsavedChanges(isDirty);
  useReportChanges(form.subscribe, onDirtyChange);
  // A table with an open session keeps taking diners until the session closes.
  const lockedOn = table?.hasLiveSession === true && table.isActive;

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    let result;
    if (table) {
      const patch = tablePatch(table, input);
      if (Object.keys(patch).length === 0) {
        onSaved(table);
        return;
      }
      result = await update({ id: table.id, body: patch });
    } else {
      result = await create(input);
    }
    if (result.ok) {
      toast({
        title: t(table ? 'saved' : 'created', { label: result.data.label }),
        tone: 'success',
      });
      onSaved(result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (table && isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('gone'), tone: 'danger' });
      await onGone();
      return;
    }
    if (isCode(result.failure, 'TABLE_LABEL_TAKEN')) {
      form.setError('label', { type: 'taken' }, { shouldFocus: true });
      return;
    }
    if (isCode(result.failure, 'TABLE_HAS_LIVE_SESSION')) await onGone();
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure))) {
      form.setError(path as Path<TableForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
      <FailureAlert failure={failure} />
      <Field
        label={t('label')}
        hint={t('labelHint')}
        required
        error={message('tableLabel', errors.label)}
      >
        {(wiring) => <Input {...wiring} autoComplete="off" {...register('label')} />}
      </Field>
      <Field label={t('seats')} hint={t('seatsHint')} error={message('tableSeats', errors.seats)}>
        {(wiring) => (
          <Input
            {...wiring}
            inputMode="numeric"
            autoComplete="off"
            className="max-w-32"
            {...register('seats')}
          />
        )}
      </Field>
      <Field
        label={t('area')}
        hint={areas.length === 0 ? t('noAreas') : undefined}
        error={message('tableArea', errors.areaId)}
      >
        {(wiring) => (
          <Controller
            control={control}
            name="areaId"
            render={({ field }) => (
              <Select
                value={field.value === '' ? NO_AREA : field.value}
                onValueChange={(value) => {
                  field.onChange(value === NO_AREA ? '' : value);
                }}
              >
                <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_AREA}>{t('noArea')}</SelectItem>
                  {areas.map((area) => (
                    <SelectItem key={area.id} value={area.id}>
                      {localizedName(area.name, locale, restaurant.defaultLocale)}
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
        name="isActive"
        render={({ field }) => (
          <SwitchField
            label={t('active')}
            hint={lockedOn ? t('activeLocked') : t('activeHint')}
            checked={field.value}
            onCheckedChange={(checked) => {
              // Switching off a table in use would be refused; say why instead.
              if (lockedOn && !checked) return;
              field.onChange(checked);
            }}
          />
        )}
      />
      {table ? (
        <div className="flex flex-col gap-1">
          <p className="text-small font-semibold">{t('address')}</p>
          <p className="break-all text-small text-muted" dir="ltr">
            {shortTableUrl(dinerPublicUrl, table.qrToken)}
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={isSubmitting}>{t(table ? 'save' : 'create')}</SubmitButton>
        <SheetClose asChild>
          <Button type="button" variant="secondary">
            {t('cancel')}
          </Button>
        </SheetClose>
      </div>
      {table ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start text-danger-text"
          onClick={() => {
            onDelete(table);
          }}
        >
          <Trash2 aria-hidden="true" />
          {t('delete')}
        </Button>
      ) : null}
    </form>
  );
}
