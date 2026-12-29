import { describe, expect, it, vi } from 'vitest';

import { type AssetView } from '@radd/shared';

import { type MenuPage, type PageUpload } from './import-pages';
import { type PagesUploadDeps, uploadPages } from './import-upload';
import { type UploadOutcome, type UploadProblem } from './uploads';

const page = (id: string, more: Partial<MenuPage> = {}): MenuPage => ({
  id,
  source: 'photo',
  file: new Blob([id]),
  filename: `${id}.jpg`,
  count: 1,
  turn: 0,
  thumb: null,
  upload: { status: 'waiting' },
  ...more,
});
const ready = (id: string): UploadOutcome => ({ ok: true, asset: { id } as AssetView });
const problem = (what: UploadProblem): UploadOutcome => ({ ok: false, problem: what });
const NETWORK = problem({ kind: 'api', failure: { kind: 'network' } });
const LIMITED = problem({ kind: 'api', failure: { kind: 'rate-limited', retryAfterSeconds: 7 } });
const TOO_SMALL = problem({ kind: 'failed', reason: 'too_small' });

function setup(answer: (name: string, attempt: number) => UploadOutcome | Promise<UploadOutcome>) {
  const attempts = new Map<string, number>();
  const uploads = new Map<string, PageUpload>();
  const controller = new AbortController();
  const deps = {
    prepare: vi.fn((one: MenuPage) => Promise.resolve(one.file)),
    upload: vi.fn<PagesUploadDeps['upload']>(({ filename, onStage }) => {
      const name = filename.replace(/\..*$/, '');
      const attempt = (attempts.get(name) ?? 0) + 1;
      attempts.set(name, attempt);
      onStage({ stage: 'uploading', fraction: 0.5 });
      return Promise.resolve(answer(name, attempt));
    }),
    wait: vi.fn<PagesUploadDeps['wait']>((id) => Promise.resolve(ready(id))),
    sleep: vi.fn(() => Promise.resolve()),
  };
  const run = (pages: MenuPage[]) =>
    uploadPages(deps, pages, {
      signal: controller.signal,
      onUpload: (id, upload) => {
        uploads.set(id, upload);
      },
    });
  return { deps, run, uploads, controller };
}

describe('uploading the pages of a menu', () => {
  it('names the files in the order of the list, whichever is ready first', async () => {
    const { run, deps, uploads } = setup(async (name) => {
      await new Promise((resolve) => setTimeout(resolve, name === 'a' ? 20 : 1));
      return ready(`asset-${name}`);
    });
    const csv = page('t', { source: 'table', filename: 't.csv', count: 3 });
    const result = await run([page('a'), page('b'), csv, page('c'), page('d')]);
    expect(result).toEqual({
      outcome: 'done',
      assetIds: ['asset-a', 'asset-b', 'asset-t', 'asset-c', 'asset-d'],
    });
    expect(uploads.get('d')).toEqual({ status: 'done', assetId: 'asset-d' });
    expect(deps.upload.mock.calls.map(([{ kind }]) => kind).sort()).toEqual([
      'menu_page',
      'menu_page',
      'menu_page',
      'menu_page',
      'spreadsheet',
    ]);
  });

  it('sends three at a time', async () => {
    let now = 0;
    let most = 0;
    const { run } = setup(async (name) => {
      now += 1;
      most = Math.max(most, now);
      await new Promise((resolve) => setTimeout(resolve, 2));
      now -= 1;
      return ready(name);
    });
    await run(Array.from({ length: 10 }, (_, index) => page(`p${String(index)}`)));
    expect(most).toBe(3);
  });

  it('keeps what is uploaded, and sends only the rest the next time', async () => {
    const { run, deps, uploads } = setup((name) => (name === 'b' ? TOO_SMALL : ready(name)));
    expect(await run([page('a'), page('b'), page('c')])).toEqual({ outcome: 'problems' });
    expect(uploads.get('b')).toMatchObject({ status: 'failed', problem: { reason: 'too_small' } });

    deps.upload.mockClear();
    const kept = page('a', { upload: { status: 'done', assetId: 'asset-a' } });
    expect(await run([kept, page('c')])).toEqual({ outcome: 'done', assetIds: ['asset-a', 'c'] });
    expect(deps.upload).toHaveBeenCalledTimes(1);
  });

  it('stops at a lost connection, with one message instead of one a page', async () => {
    const { run, deps, uploads } = setup((name) => (name === 'a' ? ready('a') : NETWORK));
    const pages = Array.from('abcdefghij', (id) => page(id));
    expect(await run(pages)).toEqual({ outcome: 'offline' });
    expect(deps.upload.mock.calls.length).toBeLessThan(6);
    expect(uploads.get('a')?.status).toBe('done');
    expect([...uploads.values()].filter(({ status }) => status === 'failed')).toEqual([]);
    expect([...uploads.values()].filter(({ status }) => status === 'working')).toEqual([]);
  });

  it('waits out "too many requests", but not for ever', async () => {
    const { run, deps } = setup((name, attempt) =>
      name === 'a' && attempt === 3 ? ready('a') : LIMITED,
    );
    expect(await run([page('a')])).toEqual({ outcome: 'done', assetIds: ['a'] });
    expect(deps.sleep).toHaveBeenCalledWith(7000, expect.anything());
    expect(await run([page('b')])).toEqual({ outcome: 'problems' });
    expect(deps.upload).toHaveBeenCalledTimes(3 + 4);
  });

  it('looks again at a file that was slow, instead of sending it twice', async () => {
    const { run, deps } = setup(() => ready('new'));
    const slow = page('a', {
      upload: { status: 'failed', problem: { kind: 'slow', assetId: 'asset-a' } },
    });
    expect(await run([slow])).toEqual({ outcome: 'done', assetIds: ['asset-a'] });
    expect(deps.upload).not.toHaveBeenCalled();
  });

  it('says so when a turned copy cannot be drawn', async () => {
    const { run, deps, uploads } = setup(ready);
    deps.prepare.mockRejectedValueOnce(new Error('no memory'));
    expect(await run([page('a', { turn: 90 }), page('b')])).toEqual({ outcome: 'problems' });
    expect(uploads.get('a')).toMatchObject({ status: 'failed', problem: { reason: 'unreadable' } });
    expect(uploads.get('b')?.status).toBe('done');
  });

  it('leaves the rest waiting when it is stopped', async () => {
    const { run, uploads, controller, deps } = setup((name) => {
      if (name === 'b') controller.abort();
      return ready(name);
    });
    const pages = Array.from('abcdefgh', (id) => page(id));
    expect(await run(pages)).toEqual({ outcome: 'stopped' });
    expect(deps.upload.mock.calls.length).toBeLessThan(5);
    expect([...uploads.values()].filter(({ status }) => status === 'working')).toEqual([]);
  });
});
