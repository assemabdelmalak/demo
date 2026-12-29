'use client';

import { Camera, FileUp } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type DragEvent, type RefObject, useEffect, useRef, useState } from 'react';

import { IMPORT_DAILY_PAGES, IMPORT_MAX_PAGES } from '@radd/shared';
import { Alert, Button, cn, useToast } from '@radd/ui';

import { PageList } from './page-list';
import { ProgressBar } from './progress-bar';
import { useStartImport } from './use-import-api';
import { type FileNote, type MenuPages, type Opening } from './use-menu-pages';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { useUnsavedChanges } from '@/components/unsaved/unsaved-changes';
import { sleep, useUploadDeps } from '@/components/uploads/use-upload';
import { failureMessage } from '@/lib/auth-errors';
import { MENU_FILE_ACCEPT, pageTotal, uploadedFraction } from '@/lib/import-pages';
import { uploadPages } from '@/lib/import-upload';
import { type CurrentImport, importRefusal, type MenuImport } from '@/lib/menu-import';
import { formatNumber } from '@/lib/numbers';
import { turnedPicture } from '@/lib/page-picture';
import { stopped, uploadAsset, waitForAsset } from '@/lib/uploads';

type Phase = 'idle' | 'uploading' | 'starting';

/**
 * Putting the pages of a paper menu together (P6-T03.a, UX §7): take photos or choose files, order, turn or
 * remove them, then upload them all and start the import. Nothing leaves the phone before that button.
 */
export function ImportCompose({
  restaurantId,
  menu,
  pagesLeft,
  recheck,
  onStarted,
  headingRef,
}: {
  restaurantId: string;
  menu: MenuPages;
  /** Pages the organisation can still import today, as last read. */
  pagesLeft: number;
  /** Reads the import page's state again; null when there was no answer. */
  recheck: () => Promise<CurrentImport | null>;
  onStarted: (started: MenuImport) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('imports');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const deps = useUploadDeps();
  const startImport = useStartImport(restaurantId);
  const { pages, dispatch, opening } = menu;
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const running = useRef<AbortController | null>(null);
  const total = pageTotal(pages);
  const uploading = phase !== 'idle';
  const busy = uploading || opening !== null;
  const tried = pages.some(({ upload }) => upload.status === 'failed' || upload.status === 'done');
  useUnsavedChanges(pages.length > 0);

  useEffect(
    () => () => {
      running.current?.abort();
    },
    [],
  );

  const refused = async (failure: Parameters<typeof importRefusal>[0]) => {
    const refusal = importRefusal(failure);
    if (!refusal) {
      if (signedOut(failure)) return;
      const { key, values } = failureMessage(failure);
      setMessage(tErrors(key, values));
    } else if ('reread' in refusal) {
      toast({ title: t(`refused.${refusal.reread}`), tone: 'neutral' });
      await recheck();
    } else {
      if (refusal.say === 'uploadAgain') dispatch({ type: 'forget-uploads' });
      setMessage(t(`refused.${refusal.say}`));
      if (refusal.say !== 'uploadAgain') await recheck();
    }
  };

  const start = async () => {
    if (busy || pages.length === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    running.current = controller;
    setMessage(null);
    setPhase('uploading');
    // Before a long upload that would only be refused at its end.
    if (total > pagesLeft) {
      const now = await recheck();
      if (stopped(signal)) {
        setPhase('idle');
        return;
      }
      if (now && total > now.pagesLeft) {
        setMessage(t('refused.dailyLimit'));
        setPhase('idle');
        return;
      }
    }
    const result = await uploadPages(
      {
        prepare: ({ file, turn }) =>
          turn === 0 ? Promise.resolve(file) : turnedPicture(file, turn),
        upload: (input) => uploadAsset(deps, input),
        wait: (assetId, waitSignal) => waitForAsset(deps, assetId, waitSignal),
        sleep,
      },
      pages,
      {
        signal,
        onUpload: (id, upload) => {
          dispatch({ type: 'upload', id, upload });
        },
      },
    );
    if (result.outcome === 'done') {
      setPhase('starting');
      const started = await startImport(result.assetIds);
      if (stopped(signal)) return;
      if (started.ok) {
        onStarted(started.data);
        return;
      }
      await refused(started.failure);
    } else if (result.outcome !== 'stopped') {
      setMessage(result.outcome === 'offline' ? t('compose.offline') : t('compose.fix'));
    }
    setPhase('idle');
  };

  return (
    <div className="flex flex-col gap-6">
      <BeforePhotos />
      <section aria-labelledby="import-pages" className="flex flex-col gap-3">
        <h2
          id="import-pages"
          ref={headingRef}
          tabIndex={-1}
          className="text-body font-semibold outline-none"
        >
          {t('compose.title')}
        </h2>
        <AddFiles onFiles={menu.add} busy={busy} />
        <OpeningText opening={opening} />
        <FileNotes notes={menu.notes} onDismiss={menu.dismissNotes} />

        {pages.length > 0 ? (
          <>
            <p className="text-small text-muted">{t('compose.hint')}</p>
            <PageList
              pages={pages}
              busy={busy}
              onMove={(page, overId) => {
                dispatch({ type: 'move', id: page.id, overId });
              }}
              onTurn={(page, name) => {
                dispatch({ type: 'turn', id: page.id });
                setSaid(t('compose.turned', { name }));
              }}
              onRemove={(page, name) => {
                dispatch({ type: 'remove', id: page.id });
                setSaid(t('compose.removed', { name }));
              }}
            />
          </>
        ) : null}
        <p role="status" className="sr-only">
          {said}
        </p>

        {pagesLeft < IMPORT_MAX_PAGES ? (
          <p className="text-small text-muted">
            {t('compose.today', { left: pagesLeft, limit: IMPORT_DAILY_PAGES })}
          </p>
        ) : null}
        {message ? <Alert tone="danger">{message}</Alert> : null}
        {uploading ? (
          <div className="flex flex-col gap-2">
            <p className="text-small font-semibold">
              {phase === 'starting'
                ? t('compose.starting')
                : t('compose.uploadingAll', {
                    percent: formatNumber(Math.floor(uploadedFraction(pages) * 100), locale),
                  })}
            </p>
            <ProgressBar
              label={t('compose.progressLabel')}
              fraction={phase === 'starting' ? 1 : uploadedFraction(pages)}
            />
            <p className="text-caption text-muted">{t('compose.keepOpen')}</p>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {pages.length > 0 ? (
            <Button disabled={busy} onClick={() => void start()}>
              {tried && !uploading ? t('compose.retry') : t('compose.start', { count: total })}
            </Button>
          ) : null}
          {phase === 'uploading' ? (
            <Button
              variant="ghost"
              onClick={() => {
                running.current?.abort();
              }}
            >
              {t('compose.stop')}
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/** Said before the first photo (the plan's privacy promises, ADR-076). */
function BeforePhotos() {
  const t = useTranslations('imports.note');
  return (
    <section
      aria-labelledby="import-note"
      className="flex flex-col gap-2 rounded-card border border-border bg-card p-4"
    >
      <h2 id="import-note" className="text-body font-semibold">
        {t('title')}
      </h2>
      <ul className="flex list-disc flex-col gap-1.5 ps-5 text-small">
        <li>{t('ai')}</li>
        <li>{t('people')}</li>
        <li>{t('private')}</li>
        <li>{t('light')}</li>
      </ul>
    </section>
  );
}

function AddFiles({
  onFiles,
  busy,
}: {
  onFiles: (files: readonly File[]) => Promise<void>;
  busy: boolean;
}) {
  const t = useTranslations('imports.compose');
  const locale = useLocale();
  const chooser = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const pick = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    // Cleared, so that choosing the same file again is noticed.
    input.value = '';
    void onFiles(files);
  };
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (!busy) void onFiles([...event.dataTransfer.files]);
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        if (!busy) setDragging(true);
      }}
      onDragLeave={() => {
        setDragging(false);
      }}
      onDrop={drop}
      className={cn(
        'flex flex-col gap-3 rounded-input border border-dashed border-line bg-surface p-4',
        dragging && 'border-primary bg-primary/5',
      )}
    >
      <div className="flex flex-wrap gap-2">
        {/* Only where there is a camera to point: a phone or tablet. */}
        <Button
          variant="secondary"
          disabled={busy}
          className="hidden pointer-coarse:inline-flex"
          onClick={() => camera.current?.click()}
        >
          <Camera aria-hidden="true" />
          {t('camera')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => chooser.current?.click()}>
          <FileUp aria-hidden="true" />
          {t('choose')}
        </Button>
      </div>
      <p className="text-caption text-muted">
        {dragging
          ? t('dropActive')
          : t('dropHint', { limit: formatNumber(IMPORT_MAX_PAGES, locale) })}
      </p>
      <input
        ref={chooser}
        type="file"
        accept={MENU_FILE_ACCEPT}
        multiple
        hidden
        data-upload="choose"
        onChange={(event) => {
          pick(event.currentTarget);
        }}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-upload="camera"
        onChange={(event) => {
          pick(event.currentTarget);
        }}
      />
    </div>
  );
}

function OpeningText({ opening }: { opening: Opening | null }) {
  const t = useTranslations('imports.compose');
  const text = !opening
    ? ''
    : opening.page && opening.total
      ? t('drawing', { name: opening.name, page: opening.page, total: opening.total })
      : t('opening', { name: opening.name });
  return (
    <p role="status" className="text-small break-words empty:hidden">
      {text}
    </p>
  );
}

function FileNotes({ notes, onDismiss }: { notes: readonly FileNote[]; onDismiss: () => void }) {
  const t = useTranslations('imports.fileProblem');
  const locale = useLocale();
  if (notes.length === 0) return null;
  const list = new Intl.ListFormat(locale);
  return (
    <Alert tone="danger" title={t('title')}>
      <div className="flex flex-col items-start gap-2">
        <ul className="flex flex-col gap-1 break-words">
          {notes.map(({ name, problem, count = 0, pages = [], limitMb }, index) => (
            <li key={`${String(index)} ${name}`}>
              {t(problem, {
                name,
                count,
                pages: list.format(pages.map((page) => formatNumber(page, locale))),
                limit: formatNumber(limitMb ?? IMPORT_MAX_PAGES, locale),
              })}
            </li>
          ))}
        </ul>
        <Button size="sm" variant="secondary" onClick={onDismiss}>
          {t('dismiss')}
        </Button>
      </div>
    </Alert>
  );
}
