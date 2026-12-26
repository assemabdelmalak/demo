'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

import { type SessionState } from '@radd/shared';

import {
  type BillCalls,
  billCalls,
  billSignature,
  type BillView,
  TableBillStore,
} from './table-bill';

export interface TableBillHandle extends BillView {
  calls: BillCalls;
  store: TableBillStore;
}

/**
 * The table's bill for the Bill tab (P5-T02.b, ADR-070). It is read when the tab opens and again
 * whenever the table's state says the bill moved on: `bill.updated` puts a new `billSummary` in the
 * state, and so does every fresh read of the state after a lost connection.
 */
export function useTableBill({
  apiUrl,
  sessionId,
  state,
  open,
}: {
  apiUrl: string;
  sessionId: string;
  state: SessionState | null;
  open: boolean;
}): TableBillHandle {
  const [calls] = useState(() => billCalls({ apiUrl, sessionId }));
  const [store] = useState(() => new TableBillStore(() => calls.read()));
  const view = useSyncExternalStore(store.subscribe, store.get, store.get);
  const summary = state?.billSummary;
  const signature = billSignature(state);
  const meId = state?.me.participantId ?? '';
  const version = state?.session.version ?? 0;

  useEffect(() => {
    if (open) store.follow(version, meId);
    else store.rest();
    // Not on every version: a draft added at the table changes no bill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, open, signature, summary]);

  useEffect(
    () => () => {
      store.rest();
    },
    [store],
  );

  return { ...view, calls, store };
}
