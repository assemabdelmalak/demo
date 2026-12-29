'use client';

import { useTranslations } from 'next-intl';
import { type FieldError } from 'react-hook-form';

import { Alert } from '@radd/ui';

import { type Failure, failureMessage } from '@/lib/auth-errors';

/** Validation message groups under `validation`; each maps zod issue codes to a sentence. */
export type ValidationField =
  | 'email'
  | 'name'
  | 'organizationName'
  | 'newPassword'
  | 'password'
  | 'code'
  | 'backupCode'
  // Restaurant settings (P2-T01.c)
  | 'restaurantName'
  | 'slug'
  | 'description'
  | 'address'
  | 'city'
  | 'phone'
  | 'whatsappNumber'
  | 'instagramHandle'
  | 'timezone'
  | 'openingHours'
  | 'openingHoursClose'
  | 'enabledLocales'
  | 'percent'
  | 'serviceChargeLabel'
  | 'lbpRate'
  | 'primaryColor'
  // Menu (P2-T03)
  | 'categoryName'
  | 'stationName'
  | 'schedule'
  | 'scheduleDays'
  | 'scheduleTime'
  | 'scheduleEnd'
  // Dishes (P2-T04.b)
  | 'dishName'
  | 'dishDescription'
  | 'dishCategory'
  | 'price'
  | 'sizes'
  | 'sizeName'
  | 'calories'
  | 'prepMinutes'
  // Options and ingredients (P2-T05, P2-T06)
  | 'groupName'
  | 'optionName'
  | 'selectCount'
  | 'options'
  | 'ingredients'
  | 'ingredientName'
  | 'modifierGroups'
  // Tables (P2-T10.b)
  | 'areaName'
  | 'tableLabel'
  | 'tableSeats'
  | 'tableArea'
  // Team (P2-T11.b)
  | 'displayName'
  | 'pin'
  | 'deviceName'
  // Glossary (P6-T04.b)
  | 'glossaryTerm'
  | 'glossaryEmpty'
  | 'glossaryNotes';

/**
 * Translates a react-hook-form error. The zod resolver puts the issue code (`too_small`,
 * `invalid_format`, …) in `type`; the schema's English message is never shown.
 */
export function useFieldMessage(): (
  field: ValidationField,
  error?: { type?: FieldError['type'] | undefined },
) => string | undefined {
  const t = useTranslations('validation');
  return (field, error) => {
    // A group of fields (a localized name, a row of opening hours) has a type only when the
    // error is its own, not one of its fields'.
    if (!error?.type) return undefined;
    const key = `${field}.${error.type}`;
    return t.has(key) ? t(key) : t('generic');
  };
}

/** A form-level failure as a translated `role="alert"` message. */
export function FailureAlert({ failure }: { failure: Failure | null }) {
  const t = useTranslations('errors');
  if (!failure) return null;
  const { key, values } = failureMessage(failure);
  return <Alert tone="danger">{t(key, values)}</Alert>;
}
