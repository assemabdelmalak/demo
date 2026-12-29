import { describe, expect, it } from 'vitest';

import { type AssetView, type PresignedUpload } from '@radd/shared';

import { type Failure, type Result } from './auth-errors';
import {
  declaredMime,
  fileRejection,
  POLL_DELAYS_MS,
  type PutResult,
  type UploadDeps,
  uploadAsset,
  type UploadOutcome,
  uploadProblemKey,
  type UploadStage,
  waitForAsset,
} from './uploads';

const ASSET_ID = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';

const asset = (overrides: Partial<AssetView> = {}): AssetView => ({
  id: ASSET_ID,
  kind: 'image',
  status: 'pending',
  mime: 'image/jpeg',
  bytes: 5,
  width: null,
  height: null,
  thumbhash: null,
  variants: [],
  failureReason: null,
  originalFilename: 'dish.jpg',
  createdAt: '2026-12-09T10:00:00.000Z',
  ...overrides,
});

const ready = asset({
  status: 'ready',
  width: 640,
  height: 480,
  thumbhash: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw',
  variants: [{ format: 'webp', width: 640, url: 'https://cdn.example/a/640.webp' }],
});

const presigned: PresignedUpload = {
  assetId: ASSET_ID,
  uploadUrl: 'https://storage.example/uploads/x?sig',
  method: 'PUT',
  headers: { 'content-type': 'image/jpeg' },
  expiresAt: '2026-12-09T10:10:00.000Z',
};

const ok = <T>(data: T): Result<T> => ({ ok: true, data });
const fail = <T>(failure: Failure): Result<T> => ({ ok: false, failure });
const rejected = (reason: string): Failure => ({
  kind: 'code',
  code: 'UPLOAD_REJECTED',
  status: 422,
  reason,
});

/** Fake API and storage that record what was called. Reads answer in turn, then repeat the last. */
function fakeDeps({
  presign = ok(presigned),
  put = { ok: true },
  complete = ok(asset()),
  reads = [ok(ready)],
}: {
  presign?: Result<PresignedUpload>;
  put?: PutResult;
  complete?: Result<AssetView>;
  reads?: Result<AssetView>[];
} = {}) {
  const calls: string[] = [];
  const keys: string[] = [];
  const slept: number[] = [];
  let readIndex = 0;
  let keyCount = 0;
  const deps: UploadDeps = {
    presign: (input, key) => {
      calls.push(`presign ${input.kind} ${input.mime} ${String(input.bytes)} ${input.filename}`);
      keys.push(key);
      return Promise.resolve(presign);
    },
    put: (upload, file, onProgress) => {
      calls.push(`put ${upload.uploadUrl} ${String(file.size)}`);
      onProgress(0.5);
      onProgress(1);
      return Promise.resolve(put);
    },
    complete: (assetId, key) => {
      calls.push(`complete ${assetId}`);
      keys.push(key);
      return Promise.resolve(complete);
    },
    read: (assetId) => {
      calls.push(`read ${assetId}`);
      const answer = reads[Math.min(readIndex, reads.length - 1)];
      readIndex += 1;
      if (!answer) throw new Error('no read answer');
      return Promise.resolve(answer);
    },
    sleep: (ms) => {
      slept.push(ms);
      return Promise.resolve();
    },
    newKey: () => {
      keyCount += 1;
      return `key-${String(keyCount)}`;
    },
  };
  return { deps, calls, keys, slept };
}

const photo = (type = 'image/jpeg', size = 5) => new Blob([new Uint8Array(size)], { type });

async function run(
  deps: UploadDeps,
  {
    file = photo(),
    filename = 'dish.jpg',
    signal = new AbortController().signal,
  }: { file?: Blob; filename?: string; signal?: AbortSignal } = {},
): Promise<{ outcome: UploadOutcome; stages: UploadStage[] }> {
  const stages: UploadStage[] = [];
  const outcome = await uploadAsset(deps, {
    kind: 'image',
    file,
    filename,
    signal,
    onStage: (stage) => stages.push(stage),
  });
  return { outcome, stages };
}

describe('declaredMime', () => {
  it('uses the browser’s type, in lower case and without parameters', () => {
    expect(declaredMime({ name: 'a.jpg', type: 'image/JPEG' })).toBe('image/jpeg');
    expect(declaredMime({ name: 'a.png', type: 'image/png; charset=binary' })).toBe('image/png');
  });

  it('declares a CSV as text/csv whatever the system reports (ADR-040)', () => {
    for (const type of ['application/vnd.ms-excel', 'text/plain', '', 'text/csv']) {
      expect(declaredMime({ name: 'Menu.CSV', type }), type).toBe('text/csv');
    }
  });

  it('falls back on the extension when the browser says nothing', () => {
    expect(declaredMime({ name: 'IMG_0042.HEIC', type: '' })).toBe('image/heic');
    expect(declaredMime({ name: 'menu.xlsx', type: '' })).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(declaredMime({ name: 'notes', type: '' })).toBe('application/octet-stream');
  });
});

describe('fileRejection', () => {
  it('refuses before uploading what the API would refuse', () => {
    expect(fileRejection('image', { name: 'a.jpg', type: 'image/jpeg', size: 1 })).toBeNull();
    expect(fileRejection('image', { name: 'a.heic', type: 'image/heic', size: 1 })).toBe(
      'heic_not_supported',
    );
    expect(fileRejection('image', { name: 'a.gif', type: 'image/gif', size: 1 })).toBe(
      'type_not_allowed',
    );
    expect(
      fileRejection('image', { name: 'a.jpg', type: 'image/jpeg', size: 10 * 1024 * 1024 + 1 }),
    ).toBe('too_large');
    expect(fileRejection('image', { name: 'a.jpg', type: 'image/jpeg', size: 0 })).toBe(
      'not_uploaded',
    );
    expect(fileRejection('spreadsheet', { name: 'menu.csv', type: '', size: 10 })).toBeNull();
  });
});

describe('uploadAsset', () => {
  it('presigns, uploads, completes and waits until the image is ready', async () => {
    const { deps, calls, keys, slept } = fakeDeps({
      reads: [ok(asset()), ok(asset()), ok(ready)],
    });
    const { outcome, stages } = await run(deps);
    expect(outcome).toEqual({ ok: true, asset: ready });
    expect(calls).toEqual([
      'presign image image/jpeg 5 dish.jpg',
      `put ${presigned.uploadUrl} 5`,
      `complete ${ASSET_ID}`,
      `read ${ASSET_ID}`,
      `read ${ASSET_ID}`,
      `read ${ASSET_ID}`,
    ]);
    // Every write has its own key.
    expect(new Set(keys).size).toBe(2);
    expect(slept).toEqual(POLL_DELAYS_MS.slice(0, 3));
    expect(stages).toEqual([
      { stage: 'uploading', fraction: 0 },
      { stage: 'uploading', fraction: 0.5 },
      { stage: 'uploading', fraction: 1 },
      { stage: 'processing' },
    ]);
  });

  it('starts over with new keys each time, so a retry never replays an expired link', async () => {
    const { deps, keys } = fakeDeps();
    await run(deps);
    await run(deps);
    expect(new Set(keys).size).toBe(4);
  });

  it('refuses a file before asking for a link', async () => {
    const { deps, calls } = fakeDeps();
    const { outcome } = await run(deps, { file: photo('image/heic'), filename: 'IMG.HEIC' });
    expect(outcome).toEqual({
      ok: false,
      problem: { kind: 'rejected', reason: 'heic_not_supported' },
    });
    expect(calls).toEqual([]);
  });

  it('reports the API’s rejection reason, at presign and at complete', async () => {
    expect((await run(fakeDeps({ presign: fail(rejected('too_large')) }).deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'rejected', reason: 'too_large' },
    });
    expect(
      (await run(fakeDeps({ complete: fail(rejected('size_mismatch')) }).deps)).outcome,
    ).toEqual({ ok: false, problem: { kind: 'rejected', reason: 'size_mismatch' } });
    // A reason this console does not know yet still reads as a refusal.
    expect((await run(fakeDeps({ presign: fail(rejected('virus_found')) }).deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'rejected', reason: 'type_not_allowed' },
    });
  });

  it('says why the worker failed the file', async () => {
    const { deps } = fakeDeps({
      reads: [ok(asset({ status: 'failed', failureReason: 'unreadable' }))],
    });
    expect((await run(deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'failed', reason: 'unreadable' },
    });
  });

  it('treats a refused PUT as a link to renew, and a lost one as offline', async () => {
    const refused = fakeDeps({ put: { ok: false, status: 403 } });
    expect((await run(refused.deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'link-refused' },
    });
    expect(refused.calls.some((call) => call.startsWith('complete'))).toBe(false);
    expect((await run(fakeDeps({ put: { ok: false, status: 0 } }).deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'api', failure: { kind: 'network' } },
    });
    expect((await run(fakeDeps({ put: { ok: false, status: 500 } }).deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'api', failure: { kind: 'unknown', status: 500 } },
    });
  });

  it('keeps waiting through a lost answer, and stops on any other failure', async () => {
    const { deps } = fakeDeps({ reads: [fail({ kind: 'network' }), ok(ready)] });
    expect((await run(deps)).outcome).toEqual({ ok: true, asset: ready });

    const signedOut: Failure = { kind: 'code', code: 'UNAUTHENTICATED', status: 401 };
    expect((await run(fakeDeps({ reads: [fail(signedOut)] }).deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'api', failure: signedOut },
    });
  });

  it('gives up waiting after about a minute and a half, as "slow"', async () => {
    const { deps, slept } = fakeDeps({ reads: [ok(asset())] });
    expect((await run(deps)).outcome).toEqual({
      ok: false,
      problem: { kind: 'slow', assetId: ASSET_ID },
    });
    const total = slept.reduce((sum, ms) => sum + ms, 0);
    expect(total).toBeGreaterThanOrEqual(80_000);
    expect(total).toBeLessThanOrEqual(100_000);
  });

  it('stops quietly when the upload is abandoned', async () => {
    const controller = new AbortController();
    const { deps, calls } = fakeDeps();
    const presign = deps.presign;
    deps.presign = async (input, key) => {
      const answer = await presign(input, key);
      controller.abort();
      return answer;
    };
    expect((await run(deps, { signal: controller.signal })).outcome).toEqual({
      ok: false,
      problem: { kind: 'aborted' },
    });
    expect(calls).toHaveLength(1);
  });
});

describe('waitForAsset', () => {
  it('looks at once from an ID, for "Check again" after a slow upload', async () => {
    const { deps, calls, slept } = fakeDeps({ reads: [ok(ready)] });
    expect(await waitForAsset(deps, ASSET_ID, new AbortController().signal)).toEqual({
      ok: true,
      asset: ready,
    });
    expect(calls).toEqual([`read ${ASSET_ID}`]);
    expect(slept).toEqual([]);
  });

  it('answers at once for an asset that is already ready or failed', async () => {
    const { deps, calls } = fakeDeps();
    expect(await waitForAsset(deps, ready, new AbortController().signal)).toEqual({
      ok: true,
      asset: ready,
    });
    const failed = asset({ status: 'failed', failureReason: null });
    expect(await waitForAsset(deps, failed, new AbortController().signal)).toEqual({
      ok: false,
      problem: { kind: 'failed', reason: 'processing_failed' },
    });
    expect(calls).toEqual([]);
  });
});

describe('uploadProblemKey', () => {
  it('gives every problem a message that says what to do next', () => {
    const cases: [Parameters<typeof uploadProblemKey>[0], string | null][] = [
      [{ kind: 'rejected', reason: 'type_not_allowed' }, 'typeNotAllowed'],
      [{ kind: 'rejected', reason: 'heic_not_supported' }, 'heic'],
      [{ kind: 'rejected', reason: 'too_large' }, 'tooLarge'],
      [{ kind: 'rejected', reason: 'not_uploaded' }, 'empty'],
      [{ kind: 'rejected', reason: 'type_mismatch' }, 'changed'],
      [{ kind: 'rejected', reason: 'size_mismatch' }, 'changed'],
      [{ kind: 'failed', reason: 'type_mismatch' }, 'notImage'],
      [{ kind: 'failed', reason: 'unreadable' }, 'unreadable'],
      [{ kind: 'failed', reason: 'too_large' }, 'tooManyPixels'],
      [{ kind: 'failed', reason: 'too_small' }, 'tooSmall'],
      [{ kind: 'failed', reason: 'missing' }, 'retry'],
      [{ kind: 'failed', reason: 'size_mismatch' }, 'retry'],
      [{ kind: 'failed', reason: 'processing_failed' }, 'retry'],
      [{ kind: 'link-refused' }, 'retry'],
      [{ kind: 'slow', assetId: ASSET_ID }, 'slow'],
      [{ kind: 'api', failure: { kind: 'network' } }, 'network'],
      [
        { kind: 'api', failure: { kind: 'code', code: 'UNAUTHENTICATED', status: 401 } },
        'signedOut',
      ],
      [{ kind: 'api', failure: { kind: 'code', code: 'FORBIDDEN', status: 403 } }, 'forbidden'],
      [{ kind: 'api', failure: { kind: 'code', code: 'NOT_FOUND', status: 404 } }, 'generic'],
      [{ kind: 'api', failure: { kind: 'rate-limited', retryAfterSeconds: 5 } }, 'generic'],
      [{ kind: 'api', failure: { kind: 'unknown', status: 500 } }, 'generic'],
      [{ kind: 'aborted' }, null],
    ];
    for (const [problem, key] of cases) {
      expect(uploadProblemKey(problem), JSON.stringify(problem)).toBe(key);
    }
  });
});
