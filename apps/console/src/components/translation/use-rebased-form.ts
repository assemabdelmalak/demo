'use client';

import { useEffect, useRef } from 'react';
import { type FieldValues, type UseFormReturn } from 'react-hook-form';

import { takeIn } from '@/lib/translations';

/**
 * Keeps an open form in step with what it edits: `saved` is the form as it would open now, kept with
 * `useMemo`. Everything the owner did not touch follows (`rebaseForm`).
 */
export function useRebasedForm<F extends FieldValues, C, O>(
  form: UseFormReturn<F, C, O>,
  saved: F,
): void {
  const before = useRef(saved);
  useEffect(() => {
    const was = before.current;
    before.current = saved;
    takeIn(form, was, saved);
  }, [form, saved]);
}
