'use client';

import { useCallback } from 'react';

import { type components } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';

import { type Result, runApi, runApiEmpty } from '@/lib/auth-errors';
import { type KitchenStation, type MenuCategory, type MenuDraft } from '@/lib/menu-categories';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type CategoryBody = components['schemas']['CreateMenuCategoryDto'];
type StationBody = components['schemas']['KitchenStationInputDto'];

/**
 * The menu editor's writes (P2-T03), each with one idempotency key per attempt (ADR-046), and
 * the reload the editor uses when someone else changed the menu meanwhile.
 */

export function useMenuReload(rid: string): () => Promise<Result<MenuDraft>> {
  const api = useApiClient();
  return useCallback(
    () => runApi(() => api.GET('/v1/restaurants/{rid}/menu', { params: { path: { rid } } })),
    [api, rid],
  );
}

export function useCreateCategory(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: CategoryBody, key): Promise<Result<MenuCategory>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/categories', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useUpdateCategory(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: CategoryBody }, key): Promise<Result<MenuCategory>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/categories/{id}', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

export function useReorderCategories(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((ids: string[], key): Promise<Result<{ items: MenuCategory[] }>> =>
    runApi(() =>
      api.PUT('/v1/restaurants/{rid}/categories/order', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body: { ids },
      }),
    ),
  );
}

export function useDeleteCategory(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, moveItemsTo }: { id: string; moveItemsTo?: string }, key): Promise<Result<null>> =>
      runApiEmpty(() =>
        api.DELETE('/v1/restaurants/{rid}/categories/{id}', {
          params: {
            path: { rid, id },
            header: { 'idempotency-key': key },
            ...(moveItemsTo ? { query: { moveItemsTo } } : {}),
          },
        }),
      ),
  );
}

export function useCreateStation(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: StationBody, key): Promise<Result<KitchenStation>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/kitchen-stations', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useRenameStation(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: StationBody }, key): Promise<Result<KitchenStation>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/kitchen-stations/{id}', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

export function useDeleteStation(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<null>> =>
    runApiEmpty(() =>
      api.DELETE('/v1/restaurants/{rid}/kitchen-stations/{id}', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}
