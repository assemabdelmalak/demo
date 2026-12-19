'use client';

import { useTranslations } from 'next-intl';

import { useToast } from '@radd/ui';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, failureMessage } from '@/lib/auth-errors';

/** Refusals that mean someone else changed the order first: say so and show it as it is now. */
const OUT_OF_DATE = new Set(['ROUND_ALREADY_DECIDED', 'ROUND_OUT_OF_DATE', 'ITEM_NOT_PENDING']);
const FLOOR_CODES: Readonly<Record<string, string>> = {
  ROUND_ALREADY_DECIDED: 'alreadyDecided',
  ROUND_OUT_OF_DATE: 'outOfDate',
  ITEM_NOT_PENDING: 'outOfDate',
  ROUND_LAST_LINE: 'lastLine',
  SESSION_CLOSED: 'sessionClosed',
  NOT_FOUND: 'outOfDate',
};

/**
 * What the floor says when a change is refused (P4-T09.a): the floor's own words for its codes,
 * the console's for the rest, and a fresh read when the order changed under the tablet's feet.
 * Returns the message it showed, for a dialog that keeps it in view.
 */
export function useFloorFailure(refresh: () => Promise<void>) {
  const t = useTranslations('floor.errors');
  const tErrors = useTranslations('errors');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  return (failure: Failure): string | null => {
    if (signedOut(failure)) return null;
    const code = failure.kind === 'code' ? failure.code : null;
    const own = code ? FLOOR_CODES[code] : undefined;
    let message: string;
    if (own) {
      message = t(own);
    } else {
      const { key, values } = failureMessage(failure);
      message = tErrors(key, values);
    }
    toast({ title: message, tone: 'danger' });
    if (code && (OUT_OF_DATE.has(code) || code === 'SESSION_CLOSED' || code === 'NOT_FOUND')) {
      void refresh();
    }
    return message;
  };
}
