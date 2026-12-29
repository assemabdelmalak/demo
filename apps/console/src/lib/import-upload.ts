import { type AssetView, type UploadableAssetKind } from '@radd/shared';

import { type MenuPage, type PageUpload } from './import-pages';
import { stopped, type UploadOutcome, type UploadProblem, type UploadStage } from './uploads';

/** Files sent side by side: a phone's connection gains nothing from more. */
const AT_ONCE = 3;
/** How often a page waits out "too many requests" before the owner is asked. */
const MAX_WAITS = 3;
const WAIT_SECONDS = 10;

export interface PagesUploadDeps {
  /** The file to send: the photo itself, or a turned copy. */
  prepare: (page: MenuPage) => Promise<Blob>;
  upload: (input: {
    kind: UploadableAssetKind;
    file: Blob;
    filename: string;
    onStage: (stage: UploadStage) => void;
    signal: AbortSignal;
  }) => Promise<UploadOutcome>;
  /** Looks again at a file that was slow to prepare. */
  wait: (assetId: string, signal: AbortSignal) => Promise<UploadOutcome>;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

export type PagesUploadResult =
  | { outcome: 'done'; assetIds: string[] }
  /** Some pages have a problem of their own, shown at each. */
  | { outcome: 'problems' }
  /** The connection is gone: what is uploaded stays, the rest is not tried. */
  | { outcome: 'offline' }
  | { outcome: 'stopped' };

const isOffline = (problem: UploadProblem) =>
  problem.kind === 'api' && problem.failure.kind === 'network';

/**
 * Uploads the pages that are not uploaded yet, a few at a time, telling `onUpload` of each. Run it again
 * after a problem: pages that are done stay done, so a lost connection costs only what was on its way.
 */
export async function uploadPages(
  deps: PagesUploadDeps,
  pages: readonly MenuPage[],
  { signal, onUpload }: { signal: AbortSignal; onUpload: (id: string, upload: PageUpload) => void },
): Promise<PagesUploadResult> {
  const done = new Map<string, string>();
  const queue: MenuPage[] = [];
  for (const page of pages) {
    if (page.upload.status === 'done') done.set(page.id, page.upload.assetId);
    else queue.push(page);
  }
  const state = { offline: false };

  const uploadOne = async (page: MenuPage): Promise<UploadOutcome> => {
    const earlier = page.upload.status === 'failed' ? page.upload.problem : null;
    if (earlier?.kind === 'slow') return deps.wait(earlier.assetId, signal);
    let file: Blob;
    try {
      file = await deps.prepare(page);
    } catch {
      return { ok: false, problem: { kind: 'failed', reason: 'unreadable' } };
    }
    for (let waits = 0; ; waits += 1) {
      const outcome = await deps.upload({
        kind: page.source === 'photo' ? 'menu_page' : 'spreadsheet',
        file,
        filename: page.filename,
        signal,
        onStage: (stage) => {
          onUpload(page.id, {
            status: 'working',
            fraction: stage.stage === 'uploading' ? stage.fraction : null,
          });
        },
      });
      if (
        outcome.ok ||
        outcome.problem.kind !== 'api' ||
        outcome.problem.failure.kind !== 'rate-limited' ||
        waits === MAX_WAITS
      ) {
        return outcome;
      }
      await deps.sleep((outcome.problem.failure.retryAfterSeconds ?? WAIT_SECONDS) * 1000, signal);
      if (stopped(signal)) return { ok: false, problem: { kind: 'aborted' } };
    }
  };

  const work = async () => {
    for (
      let page = queue.shift();
      page && !state.offline && !stopped(signal);
      page = queue.shift()
    ) {
      onUpload(page.id, { status: 'working', fraction: 0 });
      const outcome = await uploadOne(page);
      if (stopped(signal)) {
        onUpload(page.id, { status: 'waiting' });
      } else if (outcome.ok) {
        const asset: AssetView = outcome.asset;
        done.set(page.id, asset.id);
        onUpload(page.id, { status: 'done', assetId: asset.id });
      } else if (isOffline(outcome.problem)) {
        // One message for the whole list, not the same one at every page.
        state.offline = true;
        onUpload(page.id, { status: 'waiting' });
      } else {
        onUpload(page.id, { status: 'failed', problem: outcome.problem });
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));

  if (stopped(signal)) return { outcome: 'stopped' };
  const assetIds = pages.flatMap(({ id }) => done.get(id) ?? []);
  if (assetIds.length === pages.length) return { outcome: 'done', assetIds };
  return { outcome: state.offline ? 'offline' : 'problems' };
}
