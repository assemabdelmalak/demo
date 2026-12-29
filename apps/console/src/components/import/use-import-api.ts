'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useApiClient } from '@radd/api-client/react';
import {
  type ApplyImportInput,
  type EditImportDraftInput,
  IMPORT_PAGE_LINK_TTL_SECONDS,
  type ImportDraftView,
} from '@radd/shared';

import { type Result, runApi } from '@/lib/auth-errors';
import {
  type CurrentImport,
  type ImportedDishes,
  importScreen,
  type MenuImport,
} from '@/lib/menu-import';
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
    // Imported dishes can be shown or deleted on the menu page, and somebody comes back from there.
    refetchOnMount: 'always',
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
        // Another import takes the place of what the last one added.
        now ? { ...now, import: next, applied: null } : now,
      );
    },
    [client, rid],
  );
}

/** Shows what an import added, once it is applied. */
export function useShowApplied(rid: string): (applied: ImportedDishes) => void {
  const client = useQueryClient();
  return useCallback(
    (applied: ImportedDishes) => {
      client.setQueryData<CurrentImport>(currentImportKey(rid), (now) =>
        now ? { ...now, import: null, applied } : now,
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

// ── Checking the draft (P6-T03.b) ───────────────────────────────────────────────────────────

// Under the import's own key: whatever has the import read again has its draft read again too.
const draftKey = (rid: string, id: string) => [...currentImportKey(rid), 'draft', id] as const;

/** The draft of an import that waits for review. Always read afresh when the review opens. */
export function useImportDraft(rid: string, id: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: draftKey(rid, id),
    queryFn: async (): Promise<ImportDraftView> => {
      const result = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/imports/{id}/draft', { params: { path: { rid, id } } }),
      );
      if (!result.ok) throw Object.assign(new Error('draft'), { failure: result.failure });
      return result.data;
    },
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

/** Shows a draft as a change of it just answered. */
export function useShowDraft(rid: string, id: string): (next: ImportDraftView) => void {
  const client = useQueryClient();
  return useCallback(
    (next: ImportDraftView) => {
      client.setQueryData<ImportDraftView>(draftKey(rid, id), next);
    },
    [client, rid, id],
  );
}

export function useEditDraft(rid: string, id: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    (body: EditImportDraftInput, key): Promise<Result<ImportDraftView>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/imports/{id}/draft', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

export function useTranslateDraft(rid: string, id: string) {
  const api = useApiClient();
  return useIdempotentMutation((version: number, key): Promise<Result<MenuImport>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/imports/{id}/draft/translate', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
        body: { version },
      }),
    ),
  );
}

// ── On the menu (P6-T03.c) ──────────────────────────────────────────────────────────────────

/** Adds the accepted dishes: `dishes` is how many the owner sees as accepted. */
export function useApplyImport(rid: string, id: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: ApplyImportInput, key): Promise<Result<ImportedDishes>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/imports/{id}/apply', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

/** Shows the dishes of an applied import that are still hidden. */
export function useShowImported(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<ImportedDishes>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/imports/{id}/show', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

/** A page's picture, through a link that ends: it is asked for again before that, not while it shows. */
export function usePageLink(rid: string, id: string, pageId: string, enabled: boolean) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['menu-import-page', rid, id, pageId],
    enabled,
    queryFn: async (): Promise<string> => {
      const result = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/imports/{id}/pages/{pageId}/link', {
          params: { path: { rid, id, pageId } },
        }),
      );
      if (!result.ok) throw Object.assign(new Error('page link'), { failure: result.failure });
      return result.data.url;
    },
    staleTime: (IMPORT_PAGE_LINK_TTL_SECONDS - 60) * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });
}
