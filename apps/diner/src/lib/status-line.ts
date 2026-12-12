import { type OpenStatus } from '@radd/shared';

/** One part of the line under the restaurant's name, as a `menu.status` message and its values. */
export type StatusPart =
  | { key: 'table'; values: { label: string } }
  | { key: 'openUntil'; values: { time: string } }
  | { key: 'openNow' }
  | { key: 'closed' };

/**
 * "Table 12 · Open until 23:30", or "Closed now · browsing only" (UX §6.1). A restaurant that
 * entered no opening hours gets no open or closed part, so no wrong "closed" is ever shown.
 * A closed restaurant still shows its menu: diners can always browse.
 */
export function statusParts(openStatus: OpenStatus | null, tableLabel?: string): StatusPart[] {
  const parts: StatusPart[] = [];
  if (tableLabel) parts.push({ key: 'table', values: { label: tableLabel } });
  if (openStatus === null) return parts;
  if (!openStatus.isOpen) parts.push({ key: 'closed' });
  else if (openStatus.closesAt)
    parts.push({ key: 'openUntil', values: { time: openStatus.closesAt } });
  else parts.push({ key: 'openNow' });
  return parts;
}
