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
import { ImportProgress } from './import-progress';
import { ImportReview, type ReviewRestaurant } from './import-review';
import { ImportedDishesSummary } from './imported-dishes';
import {
  useCancelImport,
  useCurrentImport,
  useReadPageAgain,
  useRefreshImport,
  useShowApplied,
  useShowImport,
} from './use-import-api';
import { useMenuPages } from './use-menu-pages';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, failureMessage } from '@/lib/auth-errors';
import {
  type CurrentImport,
  type ImportedDishes,
  type ImportPage,
  importRefusal,
  importScreen,
  type MenuImport,
} from '@/lib/menu-import';
import { restaurantPath } from '@/lib/navigation';

/**
 * Menu → Import (P6-T03.a, ADR-076 to ADR-078): put the pages together and send them, then follow the
 * reading until there is a draft. The API's import decides what shows, so leaving, reloading or opening the
 * page on another phone lands in the same place. Then the draft is checked (P6-T03.b), and its accepted
 * dishes are added to the menu (P6-T03.c).
 */
export function MenuImportScreen({
  restaurant,
  initial,
  apiUrl,
}: {
  restaurant: ReviewRestaurant;
  initial: CurrentImport;
  apiUrl: string;
}) {
  const restaurantId = restaurant.id;
  const t = useTranslations('imports');
  const tErrors = useTranslations('errors');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const query = useCurrentImport(restaurantId, initial);
  const refresh = useRefreshImport(restaurantId);
  const show = useShowImport(restaurantId);
  const showApplied = useShowApplied(restaurantId);
  const cancelImport = useCancelImport(restaurantId);
  const readPageAgain = useReadPageAgain(restaurantId);
  const menu = useMenuPages();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** The page of the draft that shows, also after one was read again. */
  const [pageId, setPageId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const appliedHeading = useRef<HTMLHeadingElement>(null);
  const { import: current, applied, aiOn, pagesLeft } = query.data;
  const screen = importScreen(current);

  // The button that was pressed is gone: a reader and the keyboard go on at what replaced it.
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    (appliedHeading.current ?? heading.current)?.focus();
  }, [screen]);

  const started = (next: MenuImport) => {
    // Kept, in case the import fails or is stopped; their uploads belong to this import now.
    menu.dispatch({ type: 'forget-uploads' });
    setMessage(null);
    show(next);
  };

  // The review is long, and what was pressed can be far from its top.
  const say = (problem: string) => {
    if (screen === 'read') toast({ title: problem, tone: 'danger' });
    else setMessage(problem);
  };

  const failed = async (failure: Failure) => {
    const refusal = importRefusal(failure);
    if (refusal && 'reread' in refusal) {
      toast({ title: t(`refused.${refusal.reread}`), tone: 'neutral' });
      await refresh();
    } else if (refusal) {
      say(t(`refused.${refusal.say}`));
    } else if (!signedOut(failure)) {
      const { key, values } = failureMessage(failure);
      say(tErrors(key, values));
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

  const added = (dishes: ImportedDishes) => {
    // Its pages are on the menu: another import is of another menu.
    menu.dispatch({ type: 'clear' });
    showApplied(dishes);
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
      <div className="flex max-w-3xl flex-col gap-6">
        {applied && applied.dishes > 0 ? (
          <ImportedDishesSummary
            restaurantId={restaurantId}
            applied={applied}
            onChanged={showApplied}
            onFailed={failed}
            headingRef={appliedHeading}
          />
        ) : null}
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
        <div className="flex max-w-3xl flex-col gap-6">
          <ImportProgress
            restaurantId={restaurantId}
            current={current}
            apiUrl={apiUrl}
            refresh={refresh}
            unreachable={query.isError || query.fetchStatus === 'paused'}
            headingRef={heading}
          />
          {message ? <Alert tone="danger">{message}</Alert> : null}
        </div>
      ) : (
        <ImportReview
          restaurant={restaurant}
          current={current}
          pagesLeft={pagesLeft}
          pageId={pageId}
          onPage={setPageId}
          onReadAgain={(page) => {
            setPageId(page.id);
            void again(current.id, page);
          }}
          busy={sending}
          onShow={show}
          onAdded={added}
          onFailed={failed}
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
