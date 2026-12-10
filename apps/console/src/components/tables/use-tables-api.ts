'use client';

import { useCallback } from 'react';

import { type components } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';
import { type QrPdfLayout } from '@radd/shared';

import { type Result, runApi, runApiEmpty } from '@/lib/auth-errors';
import { type DiningArea, type DiningFloor, type DiningTable } from '@/lib/tables';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type AreaBody = components['schemas']['DiningAreaInputDto'];
type TableBody = components['schemas']['CreateDiningTableDto'];
type TablePatch = components['schemas']['UpdateDiningTableDto'];

/**
 * The tables page's reads and writes (P2-T10.b, ADR-043). Every write has one idempotency key
 * per attempt (ADR-046). The QR files come back as blobs, because the API needs the session
 * cookie and a plain link to another origin would not carry the page's error handling.
 */

export function useFloorReload(rid: string): () => Promise<Result<DiningFloor>> {
  const api = useApiClient();
  return useCallback(
    () => runApi(() => api.GET('/v1/restaurants/{rid}/tables', { params: { path: { rid } } })),
    [api, rid],
  );
}

export function useCreateArea(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: AreaBody, key): Promise<Result<DiningArea>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/areas', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useRenameArea(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: AreaBody }, key): Promise<Result<DiningArea>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/areas/{id}', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

export function useDeleteArea(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<null>> =>
    runApiEmpty(() =>
      api.DELETE('/v1/restaurants/{rid}/areas/{id}', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

export function useCreateTable(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: TableBody, key): Promise<Result<DiningTable>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/tables', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useUpdateTable(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    ({ id, body }: { id: string; body: TablePatch }, key): Promise<Result<DiningTable>> =>
      runApi(() =>
        api.PATCH('/v1/restaurants/{rid}/tables/{id}', {
          params: { path: { rid, id }, header: { 'idempotency-key': key } },
          body,
        }),
      ),
  );
}

export function useDeleteTable(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<null>> =>
    runApiEmpty(() =>
      api.DELETE('/v1/restaurants/{rid}/tables/{id}', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

export function useRegenerateQr(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((id: string, key): Promise<Result<DiningTable>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/tables/{id}/regenerate-qr', {
        params: { path: { rid, id }, header: { 'idempotency-key': key } },
      }),
    ),
  );
}

/** The printable tents as a PDF. */
export function useQrPdf(rid: string) {
  const api = useApiClient();
  return useCallback(
    (query: { layout: QrPdfLayout; tableIds: string }): Promise<Result<Blob>> =>
      runApi(() =>
        api.GET('/v1/restaurants/{rid}/tables/qr.pdf', {
          params: { path: { rid }, query },
          parseAs: 'blob',
        }),
      ),
    [api, rid],
  );
}

/** One table's code as an SVG picture, for owners who lay out their own cards. */
export function useQrSvg(rid: string) {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<Blob>> =>
      runApi(() =>
        api.GET('/v1/restaurants/{rid}/tables/{id}/qr.svg', {
          params: { path: { rid, id } },
          parseAs: 'blob',
        }),
      ),
    [api, rid],
  );
}

/** Saves a blob under a file name, through a temporary link (no new tab, no pop-up blocker). */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the URL goes.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30_000);
}
