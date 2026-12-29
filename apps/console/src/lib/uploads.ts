import {
  type AssetFailureReason,
  type AssetView,
  type PresignAssetInput,
  type PresignedUpload,
  type UploadableAssetKind,
  uploadRejection,
  UPLOAD_REJECTION_REASONS,
  type UploadRejectionReason,
} from '@radd/shared';

import { type Failure, type Result } from './auth-errors';

/**
 * Uploads from the console (P2-T02.c, ADR-040): ask the API for a link, PUT the file straight to
 * storage, tell the API it arrived, then wait while the worker checks and processes it. Pure
 * except for what `UploadDeps` does, so every outcome is unit-tested without a browser.
 */

/**
 * What the file picker offers for images. Naming the types (not `image/*`) makes an iPhone send
 * its HEIC photos as JPEG, which is all the worker can read.
 */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';

/** Types some systems report for files we accept under another name, by extension. */
const BY_EXTENSION: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
};

/**
 * The type to declare for a file: what the browser says, in lower case without parameters, or
 * from the extension when it says nothing. A `.csv` is always `text/csv`: Windows with Excel
 * reports `application/vnd.ms-excel`, and some systems `text/plain` (ADR-040). The worker checks
 * the bytes either way.
 */
export function declaredMime(file: { name: string; type: string }): string {
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  if (extension === 'csv') return 'text/csv';
  const reported = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
  return reported !== '' ? reported : (BY_EXTENSION[extension] ?? 'application/octet-stream');
}

/** Why a file cannot be uploaded as `kind`, decided before anything is sent; null if it can. */
export function fileRejection(
  kind: UploadableAssetKind,
  file: { name: string; type: string; size: number },
): UploadRejectionReason | null {
  if (file.size === 0) return 'not_uploaded';
  return uploadRejection(kind, declaredMime(file), file.size);
}

/** Why an upload did not end with a ready file, as the member is told. */
export type UploadProblem =
  /** Refused by the rules, before or after the upload (`UPLOAD_REJECTED`'s `reason`). */
  | { kind: 'rejected'; reason: UploadRejectionReason }
  /** The worker could not use the file (`GET /assets/{id}`'s `failureReason`). */
  | { kind: 'failed'; reason: AssetFailureReason }
  /** Storage refused the upload link: it expired, or the file changed. Trying again gets a new one. */
  | { kind: 'link-refused' }
  /** Uploaded, but still being processed when the console stopped waiting. */
  | { kind: 'slow'; assetId: string }
  /** The API answered something else, or did not answer. */
  | { kind: 'api'; failure: Failure }
  | { kind: 'aborted' };

export type UploadOutcome = { ok: true; asset: AssetView } | { ok: false; problem: UploadProblem };

/** Where an upload is, for the progress shown. `fraction` is of the bytes sent, 0 to 1. */
export type UploadStage = { stage: 'uploading'; fraction: number } | { stage: 'processing' };

/** The answer of storage to the PUT. */
export type PutResult = { ok: true } | { ok: false; status: number };

export interface UploadDeps {
  presign: (input: PresignAssetInput, idempotencyKey: string) => Promise<Result<PresignedUpload>>;
  put: (
    upload: PresignedUpload,
    file: Blob,
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ) => Promise<PutResult>;
  complete: (assetId: string, idempotencyKey: string) => Promise<Result<AssetView>>;
  read: (assetId: string) => Promise<Result<AssetView>>;
  /** Resolves after `ms`, or at once when `signal` aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  newKey: () => string;
}

/**
 * How long to wait before each look at a processing file: quickly at first (a logo takes well
 * under a second), then every 2 s, for about a minute and a half in all.
 */
export const POLL_DELAYS_MS: readonly number[] = [
  500,
  500,
  1_000,
  1_000,
  1_000,
  ...Array<number>(42).fill(2_000),
];

/**
 * Whether the upload was stopped. A function, not `signal.aborted` inline: TypeScript would keep
 * an earlier check's answer across the `await`s in between.
 */
export const stopped = (signal: AbortSignal): boolean => signal.aborted;

/** `UPLOAD_REJECTED`'s reason, when that is the failure. */
function rejectedReason(failure: Failure): UploadRejectionReason | null {
  if (failure.kind !== 'code' || failure.code !== 'UPLOAD_REJECTED') return null;
  const known = (UPLOAD_REJECTION_REASONS as readonly string[]).includes(failure.reason ?? '');
  return known ? (failure.reason as UploadRejectionReason) : 'type_not_allowed';
}

/**
 * One upload, start to finish. Every run uses new idempotency keys: a retry after a lost answer
 * starts over with a new link rather than replaying one that may have expired (ADR-040); an
 * abandoned `pending` file is left for the cleanup.
 */
export async function uploadAsset(
  deps: UploadDeps,
  {
    kind,
    file,
    filename,
    onStage,
    signal,
  }: {
    kind: UploadableAssetKind;
    file: Blob;
    filename: string;
    onStage: (stage: UploadStage) => void;
    signal: AbortSignal;
  },
): Promise<UploadOutcome> {
  const aborted = (): UploadOutcome => ({ ok: false, problem: { kind: 'aborted' } });
  const apiProblem = (failure: Failure): UploadOutcome => {
    const reason = rejectedReason(failure);
    return {
      ok: false,
      problem: reason ? { kind: 'rejected', reason } : { kind: 'api', failure },
    };
  };
  const named = { name: filename, type: file.type, size: file.size };
  const refused = fileRejection(kind, named);
  if (refused) return { ok: false, problem: { kind: 'rejected', reason: refused } };

  onStage({ stage: 'uploading', fraction: 0 });
  const presigned = await deps.presign(
    { kind, mime: declaredMime(named), bytes: file.size, filename },
    deps.newKey(),
  );
  if (stopped(signal)) return aborted();
  if (!presigned.ok) return apiProblem(presigned.failure);

  const put = await deps.put(
    presigned.data,
    file,
    (fraction) => {
      onStage({ stage: 'uploading', fraction });
    },
    signal,
  );
  if (stopped(signal)) return aborted();
  if (!put.ok) {
    // 403: the signature no longer holds (expired, or the file is not what was declared).
    if (put.status === 403) return { ok: false, problem: { kind: 'link-refused' } };
    return {
      ok: false,
      problem: {
        kind: 'api',
        failure: put.status === 0 ? { kind: 'network' } : { kind: 'unknown', status: put.status },
      },
    };
  }

  onStage({ stage: 'processing' });
  const completed = await deps.complete(presigned.data.assetId, deps.newKey());
  if (stopped(signal)) return aborted();
  if (!completed.ok) return apiProblem(completed.failure);
  return waitForAsset(deps, completed.data, signal);
}

/**
 * Waits while the worker processes an uploaded file, looking at it on `POLL_DELAYS_MS`. Also
 * what "Check again" runs after a `slow` problem, from the asset's ID.
 */
export async function waitForAsset(
  deps: Pick<UploadDeps, 'read' | 'sleep'>,
  start: AssetView | string,
  signal: AbortSignal,
): Promise<UploadOutcome> {
  const assetId = typeof start === 'string' ? start : start.id;
  let asset: AssetView | null = typeof start === 'string' ? null : start;
  const settled = (): UploadOutcome | null => {
    if (asset?.status === 'ready') return { ok: true, asset };
    if (asset?.status === 'failed') {
      return {
        ok: false,
        problem: { kind: 'failed', reason: asset.failureReason ?? 'processing_failed' },
      };
    }
    return null;
  };
  // From an ID, look at once; from a fresh `complete`, give the worker a moment first.
  for (const delay of asset ? POLL_DELAYS_MS : [0, ...POLL_DELAYS_MS]) {
    const outcome = settled();
    if (outcome) return outcome;
    if (delay > 0) await deps.sleep(delay, signal);
    if (stopped(signal)) return { ok: false, problem: { kind: 'aborted' } };
    const read = await deps.read(assetId);
    if (stopped(signal)) return { ok: false, problem: { kind: 'aborted' } };
    // A lost answer while waiting is not a failed upload: look again at the next turn.
    if (read.ok) asset = read.data;
    else if (read.failure.kind !== 'network' && read.failure.kind !== 'rate-limited') {
      return { ok: false, problem: { kind: 'api', failure: read.failure } };
    }
  }
  return settled() ?? { ok: false, problem: { kind: 'slow', assetId } };
}

/** A message key under `upload.problem` for a problem, so each says what to do next. */
export type UploadProblemKey =
  | 'typeNotAllowed'
  | 'heic'
  | 'tooLarge'
  | 'empty'
  | 'changed'
  | 'notImage'
  | 'unreadable'
  | 'tooManyPixels'
  | 'tooSmall'
  | 'retry'
  | 'slow'
  | 'network'
  | 'signedOut'
  | 'forbidden'
  | 'generic';

export function uploadProblemKey(problem: UploadProblem): UploadProblemKey | null {
  switch (problem.kind) {
    case 'aborted':
      return null;
    case 'rejected':
      switch (problem.reason) {
        case 'type_not_allowed':
          return 'typeNotAllowed';
        case 'heic_not_supported':
          return 'heic';
        case 'too_large':
          return 'tooLarge';
        case 'not_uploaded':
          return 'empty';
        case 'type_mismatch':
        case 'size_mismatch':
          return 'changed';
      }
      return 'generic';
    case 'failed':
      switch (problem.reason) {
        case 'type_mismatch':
          return 'notImage';
        case 'unreadable':
          return 'unreadable';
        case 'too_large':
          return 'tooManyPixels';
        case 'too_small':
          return 'tooSmall';
        case 'missing':
        case 'size_mismatch':
        case 'processing_failed':
          return 'retry';
      }
      return 'generic';
    case 'link-refused':
      return 'retry';
    case 'slow':
      return 'slow';
    case 'api':
      switch (problem.failure.kind) {
        case 'network':
          return 'network';
        case 'code':
          if (problem.failure.code === 'UNAUTHENTICATED') return 'signedOut';
          if (problem.failure.code === 'FORBIDDEN') return 'forbidden';
          return 'generic';
        default:
          return 'generic';
      }
  }
}
