'use client';

import { useState } from 'react';

import { useToast } from '@radd/ui';

import { useFloorFailure } from '@/components/floor/use-floor-failure';
import { type Result } from '@/lib/auth-errors';
import { type StaffBill } from '@/lib/table-bill';

/**
 * Sends one change to the bill (P5-T03.c): says it was done, or what the API refused, for the
 * screen to keep in view. One call at a time.
 */
export function useBillSave(onChanged: () => Promise<void>, onDone?: () => void) {
  const { toast } = useToast();
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (call: () => Promise<Result<StaffBill>>, done: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await call();
    setBusy(false);
    if (!result.ok) {
      setError(failed(result.failure));
      return;
    }
    toast({ title: done, tone: 'success' });
    onDone?.();
    await onChanged();
  };
  return { busy, error, save };
}
