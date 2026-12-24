'use client';

import { useTranslations } from 'next-intl';

import { useToast } from '@radd/ui';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, failureMessage } from '@/lib/auth-errors';

/** Refusals that mean someone else changed the order first: say so and show it as it is now. */
const OUT_OF_DATE = new Set([
  'ROUND_ALREADY_DECIDED',
  'ROUND_OUT_OF_DATE',
  'ITEM_NOT_PENDING',
  // A table's detail (P4-T09.b): the line, the person or the free table changed meanwhile.
  'ITEM_NOT_LIVE',
  'ITEM_NOT_VOIDABLE',
  'TABLE_NOT_FREE',
  'MOVE_TARGET_INVALID',
  'SHARE_TARGET_INVALID',
  'ITEM_UNAVAILABLE',
  // Ready dishes (P4-T10): another tablet served it, or the kitchen took it back.
  'ITEM_NOT_READY',
  // Waiter calls (P4-T11): another tablet marked it done.
  'CALL_CLOSED',
  // The session's life (P4-T12): a dish was sent for the person, or an order came in meanwhile.
  'PARTICIPANT_HAS_ITEMS',
  'ROUNDS_PENDING',
  // Letting someone in (ADR-059): the host, the 120 s or another tablet answered first.
  'NOT_PENDING',
  // Payments (P5-T03.b): another tablet took one first, or the bill, its people or its rate changed.
  'PAYMENT_OVER_DUE',
  'BILL_PERSON_INVALID',
  'CASH_MISMATCH',
  // Discounts and the split (P5-T03.c): the bill changed, or somebody paid meanwhile.
  'DISCOUNT_TARGET_INVALID',
  'SPLIT_LOCKED',
  'CUSTOM_SPLIT_TOTAL',
  'NOTHING_TO_BILL',
  // Closing (P5-T04.a): a dish or a void came in after the dialog read the bill.
  'BALANCE_DUE',
  'MONEY_TO_RETURN',
]);
const FLOOR_CODES: Readonly<Record<string, string>> = {
  ROUND_ALREADY_DECIDED: 'alreadyDecided',
  ROUND_OUT_OF_DATE: 'outOfDate',
  ITEM_NOT_PENDING: 'outOfDate',
  ROUND_LAST_LINE: 'lastLine',
  SESSION_CLOSED: 'sessionClosed',
  NOT_FOUND: 'outOfDate',
  ITEM_NOT_LIVE: 'outOfDate',
  ITEM_NOT_VOIDABLE: 'outOfDate',
  VOID_NEEDS_MANAGER: 'needsManager',
  TABLE_NOT_FREE: 'tableNotFree',
  MOVE_TARGET_INVALID: 'personGone',
  SHARE_TARGET_INVALID: 'personGone',
  SESSION_FULL: 'sessionFull',
  ITEM_UNAVAILABLE: 'dishUnavailable',
  SCHEDULE_CLOSED: 'dishClosed',
  OPTION_RULES: 'optionRules',
  SESSION_NOT_OPEN: 'sessionNotOpen',
  ORDERING_DISABLED: 'orderingOff',
  GROUP_ORDERING_OFF: 'eachOnOwn',
  ITEM_NOT_READY: 'notReady',
  CALL_CLOSED: 'callClosed',
  PARTICIPANT_HAS_ITEMS: 'hasItems',
  ROUNDS_PENDING: 'roundsPending',
  NOT_PENDING: 'notWaiting',
  PAYMENT_OVER_DUE: 'paymentOverDue',
  BILL_PERSON_INVALID: 'billPersonGone',
  CASH_MISMATCH: 'cashMismatch',
  DISCOUNT_TARGET_INVALID: 'discountTargetGone',
  SPLIT_LOCKED: 'splitLocked',
  CUSTOM_SPLIT_TOTAL: 'splitTotal',
  NOTHING_TO_BILL: 'nothingToBill',
  BALANCE_DUE: 'balanceDue',
  MONEY_TO_RETURN: 'moneyToReturn',
};

/**
 * What the floor and a table's detail say when a change is refused (P4-T09.a, P4-T09.b): their
 * own words for their codes, the console's for the rest, and a fresh read when the order changed
 * under the tablet's feet.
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
