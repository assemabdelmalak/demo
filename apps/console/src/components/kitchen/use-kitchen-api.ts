'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { type components } from '@radd/api-client';

import { useFloorClient } from '@/components/floor/use-floor-api';
import { type Result, runApi } from '@/lib/auth-errors';
import { type KitchenBoard, type KitchenStatus } from '@/lib/kitchen';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type LineResult = components['schemas']['KitchenLineResultDto'];
type BumpResult = components['schemas']['BumpRoundResultDto'];

export const kitchenQueryKey = (rid: string) => ['kitchen', rid] as const;

/**
 * Reads the whole board (every station): the station filter works on the tablet, so switching
 * stations needs no request. A failure keeps what is shown and says it could not be refreshed.
 */
export function useKitchenBoard(rid: string, pinSession: boolean, initial: KitchenBoard) {
  const client = useFloorClient(pinSession);
  return useQuery({
    queryKey: kitchenQueryKey(rid),
    queryFn: async (): Promise<KitchenBoard> => {
      const result = await runApi(() =>
        client().GET('/v1/restaurants/{rid}/kitchen', { params: { path: { rid } } }),
      );
      if (!result.ok) throw Object.assign(new Error('kitchen'), { failure: result.failure });
      return result.data;
    },
    initialData: initial,
    // The live channel says when to read again.
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

export function useRefreshKitchen(rid: string): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(
    () => client.invalidateQueries({ queryKey: kitchenQueryKey(rid) }),
    [client, rid],
  );
}

/** A tap on a dish (or an undo): from the status the tablet saw to the next one. */
export function useMoveDish(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    (
      { itemId, from, to }: { itemId: string; from: KitchenStatus; to: KitchenStatus },
      key,
    ): Promise<Result<LineResult>> =>
      runApi(() =>
        client().POST('/v1/restaurants/{rid}/session-items/{id}/kitchen-status', {
          params: { path: { rid, id: itemId }, header: { 'idempotency-key': key } },
          body: { from, to },
        }),
      ),
  );
}

/** "Bump order": the rest of the order is ready (the station's only, when one is picked). */
export function useBumpOrder(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation(
    (
      { roundId, stationId }: { roundId: string; stationId: string | null },
      key,
    ): Promise<Result<BumpResult>> =>
      runApi(() =>
        client().POST('/v1/restaurants/{rid}/rounds/{id}/bump', {
          params: { path: { rid, id: roundId }, header: { 'idempotency-key': key } },
          body: stationId ? { stationId } : {},
        }),
      ),
  );
}

/** The floor marks a ready dish served. */
export function useServeDish(rid: string, pinSession: boolean) {
  const client = useFloorClient(pinSession);
  return useIdempotentMutation((itemId: string, key): Promise<Result<LineResult>> =>
    runApi(() =>
      client().POST('/v1/restaurants/{rid}/session-items/{id}/served', {
        params: { path: { rid, id: itemId }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}
