'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useApiClient } from '@radd/api-client/react';
import { type AssetView, type UploadableAssetKind } from '@radd/shared';

import { runApi } from '@/lib/auth-errors';
import { requestKey } from '@/lib/request-key';
import {
  type PutResult,
  type UploadDeps,
  type UploadOutcome,
  type UploadProblem,
  stopped,
  type UploadStage,
  uploadAsset,
  waitForAsset,
} from '@/lib/uploads';

/**
 * The PUT to storage. `XMLHttpRequest`, because `fetch` cannot report upload progress. Only the
 * signed headers are sent; the browser sets `Content-Length` from the file itself.
 */
function putWithProgress(
  upload: { uploadUrl: string; headers: Record<string, string> },
  file: Blob,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<PutResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', upload.uploadUrl);
    for (const [name, value] of Object.entries(upload.headers)) {
      if (name.toLowerCase() !== 'content-length') xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      resolve(
        xhr.status >= 200 && xhr.status < 300 ? { ok: true } : { ok: false, status: xhr.status },
      );
    };
    xhr.onerror = () => {
      resolve({ ok: false, status: 0 });
    };
    xhr.onabort = () => {
      resolve({ ok: false, status: 0 });
    };
    signal.addEventListener('abort', () => {
      xhr.abort();
    });
    xhr.send(file);
  });
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** The API and storage calls of an upload, through the console's typed client. */
export function useUploadDeps(): UploadDeps {
  const api = useApiClient();
  return useMemo(
    () => ({
      presign: (body, key) =>
        runApi(() =>
          api.POST('/v1/assets/presign', { params: { header: { 'idempotency-key': key } }, body }),
        ),
      put: putWithProgress,
      complete: (id, key) =>
        runApi(() =>
          api.POST('/v1/assets/{id}/complete', {
            params: { path: { id }, header: { 'idempotency-key': key } },
          }),
        ),
      read: (id) => runApi(() => api.GET('/v1/assets/{id}', { params: { path: { id } } })),
      sleep,
      newKey: requestKey,
    }),
    [api],
  );
}

export type UploadState =
  | { status: 'idle' }
  /** `preview` is a local URL of the chosen file, shown until the processed image replaces it. */
  | { status: 'working'; stage: UploadStage; preview: string }
  | { status: 'failed'; problem: UploadProblem; file: File };

/**
 * One file input's upload: its stage for the progress shown, a local preview of the chosen file,
 * the problem if it did not work, and `retry`: the same file again, or another look at a file that
 * was slow to process. An upload still running when the component goes away is stopped.
 */
export function useUpload({
  kind,
  onReady,
}: {
  kind: UploadableAssetKind;
  /** Called with the processed file; the caller attaches it (and says so). */
  onReady: (asset: AssetView) => Promise<void> | void;
}) {
  const deps = useUploadDeps();
  const [state, setState] = useState<UploadState>({ status: 'idle' });
  const running = useRef<AbortController | null>(null);
  const latestOnReady = useRef(onReady);
  useEffect(() => {
    latestOnReady.current = onReady;
  });

  useEffect(
    () => () => {
      running.current?.abort();
    },
    [],
  );

  // A preview is released once nothing shows it any more: after the render that replaced it.
  const preview = state.status === 'working' ? state.preview : null;
  useEffect(() => {
    if (!preview) return;
    return () => {
      URL.revokeObjectURL(preview);
    };
  }, [preview]);

  /** Runs one upload (or one wait) for `file`, shown with the file's local preview. */
  const run = useCallback(
    async (
      file: File,
      task: (signal: AbortSignal, onStage: (stage: UploadStage) => void) => Promise<UploadOutcome>,
      first: UploadStage,
    ) => {
      running.current?.abort();
      const controller = new AbortController();
      running.current = controller;
      const url = URL.createObjectURL(file);
      setState({ status: 'working', stage: first, preview: url });
      const outcome = await task(controller.signal, (stage) => {
        if (!controller.signal.aborted) setState({ status: 'working', stage, preview: url });
      });
      if (stopped(controller.signal)) return;
      running.current = null;
      // The local preview stays until the caller has attached the processed image.
      if (outcome.ok) await latestOnReady.current(outcome.asset);
      if (stopped(controller.signal)) return;
      setState(
        outcome.ok ? { status: 'idle' } : { status: 'failed', problem: outcome.problem, file },
      );
    },
    [],
  );

  const start = useCallback(
    (file: File) =>
      run(
        file,
        (signal, onStage) =>
          uploadAsset(deps, { kind, file, filename: file.name, signal, onStage }),
        { stage: 'uploading', fraction: 0 },
      ),
    [deps, kind, run],
  );

  const retry = useCallback(() => {
    if (state.status !== 'failed') return;
    const { problem, file } = state;
    if (problem.kind === 'slow') {
      const { assetId } = problem;
      void run(file, (signal) => waitForAsset(deps, assetId, signal), { stage: 'processing' });
    } else {
      void start(file);
    }
  }, [deps, run, start, state]);

  const dismiss = useCallback(() => {
    setState({ status: 'idle' });
  }, []);

  return { state, start, retry, dismiss };
}
