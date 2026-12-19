'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { type ApiClient, type components } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';

import { type Result, runApi } from '@/lib/auth-errors';
import { deviceApiClient } from '@/lib/device-api';
import { type DecisionBody, type LiveFloor } from '@/lib/floor';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type DecideResult = components['schemas']['DecideRoundResultDto'];
type LineResult = components['schemas']['PendingLineResultDto'];
type RemovedResult = components['schemas']['PendingLineRemovedResultDto'];
type CallResult = components['schemas']['StaffWaiterCallResultDto'];

/**
 * Where the floor's calls go (P4-T09.a, ADR-026): a signed-in browser calls the API; a shared
 * tablet's PIN session calls the console's own address, which relays them with the device cookie
 * that the console's host keeps. A getter, called only when a request is made: the console's own
 * address is the browser's (`window.location`), which the server's render does not have.
 */
export function useFloorClient(pinSession: boolean): () => ApiClient {
  const api = useApiClient();
  return useCallback(() => (pinSession ? deviceApiClient() : api), [api, pinSession]);
}

export const floorQueryKey = (rid: string) => ['floor', rid] as const;

/** Reads the floor; a failure keeps what is shown and says the floor could not be refreshed. */
export function useLiveFloor(rid: string, pinSession: boolean, initial: LiveFloor) {
  const client = useFloorClient(pinSession);
  return useQuery({
    queryKey: floorQueryKey(rid),
    queryFn: async (): Promise<LiveFloor> => {
      const result = await runApi(() =>
        client().GET('/v1/restaurants/{rid}/live', { params: { path: { rid } } }),
      );
      if (!result.ok) throw Object.assign(new Error('floor'), { failure: result.failure });
      return result.data;
    },
    initialData: initial,
    // The live channel says when to read again; nothing else is needed.
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

/** Re-reads the floor now (after an event, a reconnect or a decision). */
export function useRefreshFloor(rid: string): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(
    () => client.invalidateQueries({ queryKey: floorQueryKey(rid) }),
    [client, rid],
  );
}

export function useDecideRound(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    (
      { roundId, body }: { roundId: string; body: DecisionBody },
      key,
    ): Promise<Result<DecideResult>> =>
      runApi(() =>
        client().POST('/v1/restaurants/{rid}/rounds/{id}/decide', {
          params: { path: { rid, id: roundId }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

export function useChangeQuantity(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    (
      { itemId, quantity }: { itemId: string; quantity: number },
      key,
    ): Promise<Result<LineResult>> =>
      runApi(() =>
        client().PATCH('/v1/restaurants/{rid}/session-items/{id}', {
          params: { path: { rid, id: itemId }, header: { 'idempotency-key': key } },
          body: { quantity },
        }),
      ),
  );
}

export function useRemoveLine(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((itemId: string, key): Promise<Result<RemovedResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/session-items/{id}/remove', {
        params: { path: { rid, id: itemId }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

/** "On my way" (`ack`) or "Done" (`resolve`) for a waiter call (P4-T11, ADR-065). */
export function useAnswerCall(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    (
      { callId, action }: { callId: string; action: 'ack' | 'resolve' },
      key,
    ): Promise<Result<CallResult>> =>
      runApi(() =>
        action === 'ack'
          ? client().POST('/v1/restaurants/{rid}/waiter-calls/{id}/ack', {
              params: { path: { rid, id: callId }, header: { 'idempotency-key': key } },
            })
          : client().POST('/v1/restaurants/{rid}/waiter-calls/{id}/resolve', {
              params: { path: { rid, id: callId }, header: { 'idempotency-key': key } },
            }),
      ),
  );
}
