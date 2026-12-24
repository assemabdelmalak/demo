'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { type components } from '@radd/api-client';

import { useFloorClient } from '@/components/floor/use-floor-api';
import { type Result, runApi } from '@/lib/auth-errors';
import { type RecordPaymentBody, type StaffBill } from '@/lib/table-bill';
import { type StaffMenu, type TableDetail } from '@/lib/table-detail';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type ItemResult = components['schemas']['SessionItemResultDto'];
type GuestResult = components['schemas']['SessionParticipantResultDto'];
type AddResult = components['schemas']['StaffAddItemResultDto'];
type TransferResult = components['schemas']['TransferSessionResultDto'];
type CloseResult = components['schemas']['CloseSessionResultDto'];
export type StaffAddBody = components['schemas']['StaffAddItemBodyDto'];

export const tableDetailKey = (rid: string, sid: string) => ['table-detail', rid, sid] as const;
const tableBillKey = (rid: string, sid: string) => ['table-bill', rid, sid] as const;
const staffMenuKey = (rid: string) => ['staff-menu', rid] as const;

/**
 * A table's detail (P4-T09.b, ADR-064): read through the same client as the floor (the API, or the
 * console's relay for a tablet's PIN session), again whenever the live channel says it changed.
 */
export function useTableDetail(
  rid: string,
  sid: string,
  pinSession: boolean,
  initial: TableDetail,
) {
  const client = useFloorClient(pinSession);
  return useQuery({
    queryKey: tableDetailKey(rid, sid),
    queryFn: async (): Promise<TableDetail> => {
      const result = await runApi(() =>
        client().GET('/v1/restaurants/{rid}/sessions/{sid}', { params: { path: { rid, sid } } }),
      );
      if (!result.ok) throw Object.assign(new Error('table'), { failure: result.failure });
      return result.data;
    },
    initialData: initial,
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

/**
 * Reads the table again, then its bill: at once while the Bill tab is open, else when it opens. A
 * table that just closed has no bill to read any more.
 */
export function useRefreshTable(rid: string, sid: string): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(async () => {
    await client.invalidateQueries({ queryKey: tableDetailKey(rid, sid) });
    const status = client.getQueryData<TableDetail>(tableDetailKey(rid, sid))?.session.status;
    if (status === 'open' || status === 'bill_requested') {
      await client.invalidateQueries({ queryKey: tableBillKey(rid, sid) });
    }
  }, [client, rid, sid]);
}

/** The table's bill (P5-T03.b, ADR-070), read while the Bill tab is open. */
export function useTableBill(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useQuery({
    queryKey: tableBillKey(rid, sid),
    queryFn: async (): Promise<StaffBill> => {
      const result = await runApi(() =>
        client().GET('/v1/restaurants/{rid}/sessions/{sid}/bill', {
          params: { path: { rid, sid } },
        }),
      );
      if (!result.ok) throw Object.assign(new Error('bill'), { failure: result.failure });
      return result.data;
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

/** Records a payment (P5-T03.b, ADR-072); the bill after it is on the screen at once. */
export function useRecordPayment(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  const queries = useQueryClient();
  return useIdempotentMutation(async (body: RecordPaymentBody, key): Promise<Result<StaffBill>> => {
    const result = await runApi(() =>
      client().POST('/v1/restaurants/{rid}/sessions/{sid}/payments', {
        params: { path: { rid, sid }, header: { 'idempotency-key': key } },
        body,
      }),
    );
    if (result.ok) queries.setQueryData<StaffBill>(tableBillKey(rid, sid), result.data);
    return result;
  });
}

/** The published menu and what is switched off, read when the dish picker opens. */
export function useStaffMenu(rid: string, pinSession: boolean, enabled: boolean) {
  const client = useFloorClient(pinSession);
  return useQuery({
    queryKey: staffMenuKey(rid),
    queryFn: async (): Promise<StaffMenu> => {
      const result = await runApi(() =>
        client().GET('/v1/restaurants/{rid}/live/menu', { params: { path: { rid } } }),
      );
      if (!result.ok) throw Object.assign(new Error('menu'), { failure: result.failure });
      return result.data;
    },
    enabled,
    staleTime: 30_000,
  });
}

export function useRefreshStaffMenu(rid: string): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(
    () => client.invalidateQueries({ queryKey: staffMenuKey(rid) }),
    [client, rid],
  );
}

export function useAddGuest(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((displayName: string, key): Promise<Result<GuestResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/sessions/{sid}/guests', {
        params: { path: { rid, sid }, header: { 'idempotency-key': key } },
        body: { displayName },
      }),
    ),
  );
}

export function useStaffAdd(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((body: StaffAddBody, key): Promise<Result<AddResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/sessions/{sid}/items', {
        params: { path: { rid, sid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useTransferTable(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((tableId: string, key): Promise<Result<TransferResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/sessions/{sid}/transfer', {
        params: { path: { rid, sid }, header: { 'idempotency-key': key } },
        body: { tableId },
      }),
    ),
  );
}

/** Staff take someone off the table, or turn away someone waiting (P4-T12, GO §3.4). */
export function useRemovePerson(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((pid: string, key): Promise<Result<GuestResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/sessions/{sid}/participants/{pid}/remove', {
        params: { path: { rid, sid, pid }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

/** Staff let in someone waiting at a locked table (GO §3.4, ADR-059), as the host can. */
export function useLetIn(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((pid: string, key): Promise<Result<GuestResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/sessions/{sid}/participants/{pid}/approve', {
        params: { path: { rid, sid, pid }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

/** Staff close the table (P4-T12, GO §3.1): every phone shows the thank-you screen. */
export function useCloseTable(rid: string, sid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((_: null, key): Promise<Result<CloseResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/sessions/{sid}/close', {
        params: { path: { rid, sid }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

export function useMoveLine(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    (
      { itemId, toParticipantId }: { itemId: string; toParticipantId: string },
      key,
    ): Promise<Result<ItemResult>> =>
      runApi(() =>
        client().POST('/v1/restaurants/{rid}/session-items/{id}/move', {
          params: { path: { rid, id: itemId }, header: { 'idempotency-key': key } },
          body: { toParticipantId },
        }),
      ),
  );
}

export function useShareLine(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    (
      { itemId, participantIds }: { itemId: string; participantIds: string[] },
      key,
    ): Promise<Result<ItemResult>> =>
      runApi(() =>
        client().PUT('/v1/restaurants/{rid}/session-items/{id}/shares', {
          params: { path: { rid, id: itemId }, header: { 'idempotency-key': key } },
          body: {
            shares:
              participantIds.length > 1
                ? participantIds.map((participantId) => ({ participantId, weight: 1 }))
                : [],
          },
        }),
      ),
  );
}

export function useVoidLine(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    ({ itemId, reason }: { itemId: string; reason: string }, key): Promise<Result<ItemResult>> =>
      runApi(() =>
        client().POST('/v1/restaurants/{rid}/session-items/{id}/void', {
          params: { path: { rid, id: itemId }, header: { 'idempotency-key': key } },
          body: { reason },
        }),
      ),
  );
}
