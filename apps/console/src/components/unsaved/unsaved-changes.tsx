'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
} from '@radd/ui';

import { leaveTarget } from '@/lib/unsaved-changes';

interface UnsavedChanges {
  report: (key: string, dirty: boolean) => void;
}

const UnsavedChangesContext = createContext<UnsavedChanges | null>(null);

/**
 * Asks before an owner leaves a page with an edit they have not saved (P2-T04.b): a link inside
 * the console opens "Discard your changes?", and leaving the console (closing the tab, a reload,
 * another site) gets the browser's own question. Each form reports itself with
 * `useUnsavedChanges`. The browser's Back button is not caught: the App Router offers no way to
 * hold it.
 */
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [dirty, setDirty] = useState<ReadonlySet<string>>(() => new Set());
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const report = useCallback((key: string, isDirty: boolean) => {
    setDirty((current) => {
      if (current.has(key) === isDirty) return current;
      const next = new Set(current);
      if (isDirty) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const anyDirty = dirty.size > 0;

  useEffect(() => {
    if (!anyDirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    // Capturing on the document runs before Next's own link handler, so the navigation can be
    // held until the owner answers.
    const click = (event: MouseEvent) => {
      const href = leaveTarget(event, window.location.href);
      if (href === null) return;
      event.preventDefault();
      event.stopPropagation();
      setLeavingTo(href);
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', click, true);
    };
  }, [anyDirty]);

  const value = useMemo(() => ({ report }), [report]);
  return (
    <UnsavedChangesContext value={value}>
      {children}
      <DiscardChangesDialog
        open={leavingTo !== null}
        onKeep={() => {
          setLeavingTo(null);
        }}
        onDiscard={() => {
          const href = leavingTo;
          setLeavingTo(null);
          if (href) router.push(href);
        }}
      />
    </UnsavedChangesContext>
  );
}

/** Tells the page whether this form holds an edit that is not saved yet. */
export function useUnsavedChanges(dirty: boolean): void {
  const context = useContext(UnsavedChangesContext);
  const key = useId();
  useEffect(() => {
    context?.report(key, dirty);
    return () => {
      context?.report(key, false);
    };
  }, [context, key, dirty]);
}

/**
 * A sheet that asks before it closes over an unsaved edit. Its form reports with `setDirty`; the
 * sheet's close requests (its X, Cancel, Escape, a tap outside) go through `requestClose`. A
 * save closes the sheet directly, without asking.
 */
export function useGuardedClose(close: () => void) {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const requestClose = () => {
    if (dirty) setAsking(true);
    else close();
  };
  const dialog = (
    <DiscardChangesDialog
      open={asking}
      onKeep={() => {
        setAsking(false);
      }}
      onDiscard={() => {
        setAsking(false);
        setDirty(false);
        close();
      }}
    />
  );
  return { setDirty, requestClose, dialog };
}

/** "Discard your changes?": the owner keeps editing (the default) or lets the edit go. */
export function DiscardChangesDialog({
  open,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations('unsaved');
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onKeep();
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{t('title')}</AlertDialogTitle>
        <AlertDialogDescription>{t('description')}</AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('keep')}</AlertDialogCancel>
          <Button type="button" variant="danger" onClick={onDiscard}>
            {t('discard')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
