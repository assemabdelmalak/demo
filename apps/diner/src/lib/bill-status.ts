import { type BillPersonStatus } from '@radd/shared/billing';
import { type StatusTone } from '@radd/ui';

/** How a person's status on the bill looks, on the Bill tab and on their receipt. */
export const BILL_STATUS_TONES: Record<BillPersonStatus, StatusTone> = {
  unpaid: 'draft',
  partial: 'waiting',
  paid: 'ready',
  covered_by: 'ready',
};
