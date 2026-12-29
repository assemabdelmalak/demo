'use client';

import { useCallback } from 'react';

import { type components } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';

import {
  type AllergenMatrix,
  type DishAllergens,
  type SetAllergensBody,
  type SuggestionRun,
} from '@/lib/allergens';
import { type Result, runApi } from '@/lib/auth-errors';
import { type MenuItem } from '@/lib/menu-items';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type BulkBody = components['schemas']['BulkSetAllergenDto'];

/**
 * The allergen workflow's reads and writes (P2-T07, ADR-039), each write with one idempotency
 * key per attempt (ADR-046).
 */

export function useLoadDishAllergens(rid: string) {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<DishAllergens>> =>
      runApi(() =>
        api.GET('/v1/restaurants/{rid}/items/{id}/allergens', { params: { path: { rid, id } } }),
      ),
    [api, rid],
  );
}

/** The dish as saved now, to check the drawer's copy of what a confirmation covers. */
export function useLoadItem(rid: string) {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<MenuItem>> =>
      runApi(() => api.GET('/v1/restaurants/{rid}/items/{id}', { params: { path: { rid, id } } })),
    [api, rid],
  );
}

export function useLoadAllergenMatrix(rid: string) {
  const api = useApiClient();
  return useCallback(
    (): Promise<Result<AllergenMatrix>> =>
      runApi(() =>
        api.GET('/v1/restaurants/{rid}/allergens/matrix', { params: { path: { rid } } }),
      ),
    [api, rid],
  );
}

/** Sets the statuses and notes the body names, and nothing else. */
export function useSetDishAllergens(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: SetAllergensBody }, key): Promise<Result<DishAllergens>> =>
      runApi(() =>
        api.PUT('/v1/restaurants/{rid}/items/{id}/allergens', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

/** Confirms all 14 for the dish exactly as the screen showed it (`basisHash`). */
export function useConfirmDishAllergens(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, basisHash }: { id: string; basisHash: string }, key): Promise<Result<DishAllergens>> =>
      runApi(() =>
        api.POST('/v1/restaurants/{rid}/items/{id}/allergens/confirm', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body: { acknowledgement: true, basisHash },
        }),
      ),
  );
}

/** Has AI suggest allergens for these dishes (ADR-080); the answer is the run to follow. */
export function useStartSuggestions(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((itemIds: string[], key): Promise<Result<SuggestionRun>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/allergens/suggest', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body: { itemIds },
      }),
    ),
  );
}

export function useLoadSuggestionRun(rid: string) {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<SuggestionRun>> =>
      runApi(() =>
        api.GET('/v1/restaurants/{rid}/allergens/suggest/{id}', { params: { path: { rid, id } } }),
      ),
    [api, rid],
  );
}

/** One allergen set to one status on several dishes: a matrix column. Never confirms. */
export function useBulkSetAllergen(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: BulkBody, key): Promise<Result<{ items: DishAllergens[] }>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/allergens/bulk-set', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}
