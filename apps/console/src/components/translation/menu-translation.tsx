'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';

import { type MenuPart, type TranslatedEntityKind } from '@radd/shared';

import { useLoadTranslationRun, useStartTranslation } from './use-translation-api';

import { followRun } from '@/components/ai/follow-run';
import { draftSummaryKey } from '@/components/publish/use-publish-api';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure } from '@/lib/auth-errors';
import { type MenuDraft } from '@/lib/menu-categories';
import { type TranslationMarks, type TranslationResult } from '@/lib/translations';

/** What came of the last translation, and where on the page it was asked for. */
export type TranslationOutcome = { place: string } & (
  { result: TranslationResult } | { failure: Failure }
);

interface MenuTranslation {
  draft: MenuDraft;
  /** The place on the page whose translation is on its way; one at a time for a restaurant. */
  running: string | null;
  outcome: TranslationOutcome | null;
  translate: (place: string, part: MenuPart, clearConfirmations?: boolean) => Promise<void>;
  /** Somebody vouched for a machine's words: these marks are left. */
  onMarks: (of: TranslatedEntityKind, id: string, marks: TranslationMarks) => void;
  refresh: () => Promise<void>;
}

const Context = createContext<MenuTranslation | null>(null);

/**
 * Translating from the menu page (P6-T04.b, ADR-079): the page's own section and every drawer share one
 * run, since a restaurant has one at a time, and it goes on when a drawer closes. When it ends the menu
 * is read again; a drawer open meanwhile takes the new words in (`useRebasedForm`).
 */
export function MenuTranslationProvider({
  draft,
  refresh,
  onMarks,
  children,
}: {
  draft: MenuDraft;
  /** Reads the menu again. */
  refresh: () => Promise<void>;
  onMarks: MenuTranslation['onMarks'];
  children: ReactNode;
}) {
  const { restaurantId, enabledLocales } = draft;
  const start = useStartTranslation(restaurantId);
  const load = useLoadTranslationRun(restaurantId);
  const queryClient = useQueryClient();
  const signedOut = useSignedOutRedirect();
  const [running, setRunning] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<TranslationOutcome | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const translate = async (place: string, part: MenuPart, clearConfirmations = false) => {
    if (running !== null) return;
    setRunning(place);
    setOutcome(null);
    const started = await start({
      ...(part.itemIds ? { itemIds: [...part.itemIds] } : {}),
      ...(part.categoryIds ? { categoryIds: [...part.categoryIds] } : {}),
      targetLocales: enabledLocales,
      clearConfirmations,
    });
    const run = started.ok
      ? await followRun(
          () => load(started.data.id),
          () => here.current,
        )
      : started;
    // The page was left.
    if (!run) return;
    if (started.ok) {
      // Also after a failure: what was translated before it is on the menu.
      await refresh();
      void queryClient.invalidateQueries({ queryKey: draftSummaryKey(restaurantId) });
    }
    setRunning(null);
    if (!run.ok) {
      if (!signedOut(run.failure)) setOutcome({ place, failure: run.failure });
      return;
    }
    setOutcome({
      place,
      result: run.data ?? { translated: 0, left: 0, confirmedDishes: 0, failure: 'internal' },
    });
  };

  return (
    <Context value={{ draft, running, outcome, translate, onMarks, refresh }}>{children}</Context>
  );
}

export function useMenuTranslation(): MenuTranslation {
  const value = useContext(Context);
  if (!value) throw new Error('useMenuTranslation needs a MenuTranslationProvider');
  return value;
}
