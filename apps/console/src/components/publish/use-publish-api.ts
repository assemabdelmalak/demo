'use client';

import {
  type QueryClient,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';

import { useApiClient } from '@radd/api-client/react';

import { type Result, runApi, runApiEmpty } from '@/lib/auth-errors';
import {
  changesDraft,
  type CreatedPreview,
  type MenuDraftSummary,
  type PublishResult,
} from '@/lib/publish';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

/**
 * The publish bar's reads and writes (P2-T08.b, ADR-041). The draft summary is asked again after
 * every write to the menu (the client's middleware below), when the window regains focus, and
 * after a publish, so "unpublished changes" follows the owner's edits.
 */

const VERSIONS_PAGE = 10;

export const draftSummaryKey = (rid: string) => ['menu-draft-summary', rid] as const;
const versionsKey = (rid: string) => ['menu-versions', rid] as const;
const previewsKey = (rid: string) => ['menu-previews', rid] as const;
const membersKey = ['organization-members'] as const;

export function useDraftSummary(rid: string, initial: MenuDraftSummary) {
  const api = useApiClient();
  const queryClient = useQueryClient();
  useEffect(() => {
    const middleware = {
      onResponse({ request, response }: { request: Request; response: Response }) {
        if (response.ok && changesDraft(request.method, request.url, rid)) {
          void queryClient.invalidateQueries({ queryKey: draftSummaryKey(rid) });
        }
        return undefined;
      },
    };
    api.use(middleware);
    return () => {
      api.eject(middleware);
    };
  }, [api, queryClient, rid]);
  return useQuery({
    queryKey: draftSummaryKey(rid),
    initialData: initial,
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const result = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/menu/draft', { params: { path: { rid } } }),
      );
      if (!result.ok) throw new Error('menu draft summary failed');
      return result.data;
    },
  });
}

export function useMenuVersions(rid: string, enabled: boolean) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: versionsKey(rid),
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const result = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/menu/versions', {
          params: {
            path: { rid },
            query: { limit: VERSIONS_PAGE, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      );
      if (!result.ok) throw new Error('menu versions failed');
      return result.data;
    },
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function usePreviewLinks(rid: string, enabled: boolean) {
  const api = useApiClient();
  return useQuery({
    queryKey: previewsKey(rid),
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const result = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/menu/previews', { params: { path: { rid } } }),
      );
      if (!result.ok) throw new Error('preview links failed');
      return result.data.items;
    },
  });
}

/** The organisation's members, to say who published a version or made a link. */
export function useMembers(enabled: boolean) {
  const api = useApiClient();
  return useQuery({
    queryKey: membersKey,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const result = await runApi(() =>
        api.GET('/v1/organizations/current/members', { params: { query: { limit: 100 } } }),
      );
      if (!result.ok) throw new Error('members failed');
      return result.data.items;
    },
  });
}

/**
 * Publishes the draft the dialog showed. The draft's hash is the attempt's input, so a retry of
 * the same draft keeps its idempotency key (ADR-046) and a changed draft gets a new one.
 */
export function usePublishMenu(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    (_draft: { snapshotHash: string }, key): Promise<Result<PublishResult>> =>
      runApi(() =>
        api.POST('/v1/restaurants/{rid}/menu/publish', {
          params: { path: { rid }, header: { 'idempotency-key': key } },
        }),
      ),
  );
}

export function useCreatePreview(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    (_draft: { snapshotHash: string }, key): Promise<Result<CreatedPreview>> =>
      runApi(() =>
        api.POST('/v1/restaurants/{rid}/menu/previews', {
          params: { path: { rid }, header: { 'idempotency-key': key } },
        }),
      ),
  );
}

export function useCancelPreview(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<null>> =>
    runApiEmpty(() =>
      api.DELETE('/v1/restaurants/{rid}/menu/previews/{id}', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

/** After a publish, preview or cancel: the bar, the versions and the links are read again. */
export function refreshPublishing(queryClient: QueryClient, rid: string): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: draftSummaryKey(rid) }),
    queryClient.invalidateQueries({ queryKey: versionsKey(rid) }),
    queryClient.invalidateQueries({ queryKey: previewsKey(rid) }),
  ]);
}
