'use client';

import { useCallback } from 'react';

import { type components } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';

import { type Result, runApi, runApiEmpty } from '@/lib/auth-errors';
import { type KitchenStation, type MenuCategory, type MenuDraft } from '@/lib/menu-categories';
import { type MenuItem } from '@/lib/menu-items';
import { type ModifierGroup } from '@/lib/modifier-groups';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type CategoryBody = components['schemas']['CreateMenuCategoryDto'];
type StationBody = components['schemas']['KitchenStationInputDto'];
type ItemBody = components['schemas']['CreateMenuItemDto'];
type ItemPatch = components['schemas']['UpdateMenuItemDto'];
type BulkBody = components['schemas']['BulkMenuItemsDto'];
type GroupBody = components['schemas']['CreateModifierGroupDto'];
type GroupPatch = components['schemas']['UpdateModifierGroupDto'];
type ConfirmBody = components['schemas']['ConfirmModifierOptionAllergensDto'];

/**
 * The menu editor's writes (P2-T03, dishes from P2-T04.b), each with one idempotency key per attempt (ADR-046), and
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

// ── Dishes (P2-T04.b) ───────────────────────────────────────────────────────────────────────

export function useCreateItem(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: ItemBody, key): Promise<Result<MenuItem>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/items', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

/** Any of a dish's fields, its sizes included, in one save. */
export function useUpdateItem(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: ItemPatch }, key): Promise<Result<MenuItem>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/items/{id}', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

/** The 86 switch: sold out for now, or back. */
export function useSetItemAvailability(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, isAvailable }: { id: string; isAvailable: boolean }, key): Promise<Result<MenuItem>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/items/{id}/availability', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body: { isAvailable },
        }),
      ),
  );
}

export function useReorderItems(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    (
      { categoryId, ids }: { categoryId: string; ids: string[] },
      key,
    ): Promise<Result<{ items: MenuItem[] }>> =>
      runApi(() =>
        api.PUT('/v1/restaurants/{rid}/categories/{id}/items/order', {
          params: { path: { rid, id: categoryId }, header: { 'idempotency-key': key } },
          body: { ids },
        }),
      ),
  );
}

export function useBulkItems(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: BulkBody, key): Promise<Result<{ items: MenuItem[] }>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/items/bulk', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useDeleteItem(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<null>> =>
    runApiEmpty(() =>
      api.DELETE('/v1/restaurants/{rid}/items/{id}', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

// ── Groups of options (P2-T05) ──────────────────────────────────────────────────────────────

export function useCreateGroup(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: GroupBody, key): Promise<Result<ModifierGroup>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/modifier-groups', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useUpdateGroup(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: GroupPatch }, key): Promise<Result<ModifierGroup>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/modifier-groups/{id}', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

export function useDeleteGroup(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<null>> =>
    runApiEmpty(() =>
      api.DELETE('/v1/restaurants/{rid}/modifier-groups/{id}', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

/** Confirms an option's allergen impact as the screen showed it (`addsAllergens`). */
export function useConfirmOptionAllergens(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: ConfirmBody }, key): Promise<Result<ModifierGroup>> =>
      runApi(() =>
        api.POST('/v1/restaurants/{rid}/modifier-options/{id}/confirm-allergens', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}
