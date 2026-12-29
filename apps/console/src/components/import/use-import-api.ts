'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useApiClient } from '@radd/api-client/react';

import { type Result, runApi } from '@/lib/auth-errors';
import { type CurrentImport, importScreen, type MenuImport } from '@/lib/menu-import';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

/** The live channel says at once when a page is read; this is for when it does not (CLAUDE §3.6). */
const POLL_MS = 5_000;

const currentImportKey = (rid: string) => ['menu-import', rid] as const;

export function useCurrentImport(rid: string, initial: CurrentImport) {
  const api = useApiClient();
  return useQuery({
    queryKey: currentImportKey(rid),
    queryFn: async (): Promise<CurrentImport> => {
      const result = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/imports/current', { params: { path: { rid } } }),
      );
      if (!result.ok) throw Object.assign(new Error('import'), { failure: result.failure });
      return result.data;
    },
    initialData: initial,
    staleTime: Number.POSITIVE_INFINITY,
    refetchInterval: ({ state }) =>
      importScreen(state.data?.import ?? null) === 'working' ? POLL_MS : false,
    retry: 1,
  });
}

/** Reads the import again now. */
export function useRefreshImport(rid: string): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(
    () => client.invalidateQueries({ queryKey: currentImportKey(rid) }),
    [client, rid],
  );
}

/** Shows an import as the API just answered it, without waiting for another read. */
export function useShowImport(rid: string): (next: MenuImport | null) => void {
  const client = useQueryClient();
  return useCallback(
    (next: MenuImport | null) => {
      client.setQueryData<CurrentImport>(currentImportKey(rid), (now) =>
        now ? { ...now, import: next } : now,
      );
    },
    [client, rid],
  );
}

export function useStartImport(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((assetIds: string[], key): Promise<Result<MenuImport>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/imports', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body: { assetIds, options: { targetLocales: ['ar', 'en'] } },
      }),
    ),
  );
}

export function useCancelImport(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<MenuImport>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/imports/{id}/cancel', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

export function useReadPageAgain(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, pageId }: { id: string; pageId: string }, key): Promise<Result<MenuImport>> =>
      runApi(() =>
        api.POST('/v1/restaurants/{rid}/imports/{id}/pages/{pageId}/retry', {
          params: { path: { rid, id, pageId }, header: { 'idempotency-key': key } },
        }),
      ),
  );
}
