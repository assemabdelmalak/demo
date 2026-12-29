'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  useToast,
} from '@radd/ui';

import { ImportCompose } from './import-compose';
import { ImportProgress, ImportRead } from './import-progress';
import {
  useCancelImport,
  useCurrentImport,
  useReadPageAgain,
  useRefreshImport,
  useShowImport,
} from './use-import-api';
import { useMenuPages } from './use-menu-pages';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, failureMessage } from '@/lib/auth-errors';
import {
  type CurrentImport,
  type ImportPage,
  importRefusal,
  importScreen,
  type MenuImport,
} from '@/lib/menu-import';
import { restaurantPath } from '@/lib/navigation';

/**
 * Menu → Import (P6-T03.a, ADR-076 to ADR-078): put the pages together and send them, then follow the
 * reading until there is a draft. The API's import decides what shows, so leaving, reloading or opening the
 * page on another phone lands in the same place. Checking the draft is P6-T03.b.
 */
export function MenuImportScreen({
  restaurantId,
  initial,
  apiUrl,
}: {
  restaurantId: string;
  initial: CurrentImport;
  apiUrl: string;
}) {
  const t = useTranslations('imports');
  const tErrors = useTranslations('errors');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const query = useCurrentImport(restaurantId, initial);
  const refresh = useRefreshImport(restaurantId);
  const show = useShowImport(restaurantId);
  const cancelImport = useCancelImport(restaurantId);
  const readPageAgain = useReadPageAgain(restaurantId);
  const menu = useMenuPages();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { import: current, aiOn, pagesLeft } = query.data;
  const screen = importScreen(current);

  // The button that was pressed is gone: a reader and the keyboard go on at what replaced it.
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    heading.current?.focus();
  }, [screen]);

  const started = (next: MenuImport) => {
    // Kept, in case the import fails or is stopped; their uploads belong to this import now.
    menu.dispatch({ type: 'forget-uploads' });
    setMessage(null);
    show(next);
  };

  const failed = async (failure: Failure) => {
    const refusal = importRefusal(failure);
    if (refusal && 'reread' in refusal) {
      toast({ title: t(`refused.${refusal.reread}`), tone: 'neutral' });
      await refresh();
    } else if (refusal) {
      setMessage(t(`refused.${refusal.say}`));
    } else if (!signedOut(failure)) {
      const { key, values } = failureMessage(failure);
      setMessage(tErrors(key, values));
    }
  };

  const cancel = async (importId: string) => {
    setSending(true);
    setMessage(null);
    const result = await cancelImport(importId);
    setSending(false);
    setAsking(false);
    if (!result.ok) {
      await failed(result.failure);
      return;
    }
    // These pages were read: another import is of another menu.
    if (screen === 'read') menu.dispatch({ type: 'clear' });
    show(null);
    toast({ title: t('cancel.done'), tone: 'success' });
    await refresh();
  };

  const again = async (importId: string, page: ImportPage) => {
    setSending(true);
    setMessage(null);
    const result = await readPageAgain({ id: importId, pageId: page.id });
    setSending(false);
    if (result.ok) show(result.data);
    else await failed(result.failure);
  };

  if (!current || screen === 'compose') {
    return (
      <div className="flex flex-col gap-6">
        {current?.failure ? (
          <Alert tone="danger" title={t('lastFailed')}>
            {t(`failure.${current.failure}`)}
          </Alert>
        ) : null}
        {aiOn ? (
          <ImportCompose
            restaurantId={restaurantId}
            menu={menu}
            pagesLeft={pagesLeft}
            recheck={async () => (await query.refetch()).data ?? null}
            onStarted={started}
            headingRef={heading}
          />
        ) : (
          <Alert tone="info">
            <p>{t('failure.ai_off')}</p>
            <Button asChild size="sm" variant="secondary" className="mt-2">
              <Link href={restaurantPath(restaurantId)}>{t('byHand')}</Link>
            </Button>
          </Alert>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {screen === 'working' ? (
        <>
          <ImportProgress
            restaurantId={restaurantId}
            current={current}
            apiUrl={apiUrl}
            refresh={refresh}
            unreachable={query.isError || query.fetchStatus === 'paused'}
            headingRef={heading}
          />
          {message ? <Alert tone="danger">{message}</Alert> : null}
        </>
      ) : (
        <ImportRead
          current={current}
          onReadAgain={(page) => void again(current.id, page)}
          readingAgain={sending}
          message={message}
          headingRef={heading}
        />
      )}
      {current.status === 'applying' ? null : (
        <Button
          variant="ghost"
          className="self-start text-danger-text"
          onClick={() => {
            setAsking(true);
          }}
        >
          {screen === 'read' ? t('cancel.discard') : t('cancel.stop')}
        </Button>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('cancel.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('cancel.description')}</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel.keep')}</AlertDialogCancel>
            <Button variant="danger" disabled={sending} onClick={() => void cancel(current.id)}>
              {t('cancel.confirm')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
