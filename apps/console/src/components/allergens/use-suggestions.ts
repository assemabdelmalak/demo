'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { MAX_ORDERED_IDS } from '@radd/shared';

import { useLoadSuggestionRun, useStartSuggestions } from './use-allergens-api';

import { followRun } from '@/components/ai/follow-run';
import { addResults, type SuggestionResult } from '@/lib/allergens';
import { type Failure, type Result } from '@/lib/auth-errors';

/**
 * Asks AI for allergen suggestions and follows the run until it ends (ADR-080). The run is the
 * server's: leaving the page stops only the following. Null when the page was left.
 */
export function useSuggestions(rid: string): {
  suggest: (itemIds: readonly string[]) => Promise<Result<SuggestionResult> | null>;
  busy: boolean;
} {
  const start = useStartSuggestions(rid);
  const load = useLoadSuggestionRun(rid);
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const follow = useCallback(
    async (itemIds: string[]): Promise<Result<SuggestionResult> | null> => {
      const started = await start(itemIds);
      if (!started.ok) return started;
      const { id } = started.data;
      const run = await followRun(
        () => load(id),
        () => here.current,
      );
      if (!run?.ok) return run;
      const { data } = run;
      return {
        ok: true,
        data: data ?? { dishes: 0, suggestions: 0, left: itemIds.length, failure: 'internal' },
      };
    },
    [start, load],
  );

  const suggest = useCallback(
    async (itemIds: readonly string[]) => {
      setBusy(true);
      let total: SuggestionResult = { dishes: 0, suggestions: 0, left: 0, failure: null };
      let problem: Failure | null = null;
      for (let at = 0; at < itemIds.length && !problem; at += MAX_ORDERED_IDS) {
        const result = await follow(itemIds.slice(at, at + MAX_ORDERED_IDS));
        if (!result) return null;
        if (result.ok) total = addResults(total, result.data);
        else problem = result.failure;
        // AI is off or at its limit: the next part would end the same way.
        if (total.failure) {
          total.left += Math.max(0, itemIds.length - at - MAX_ORDERED_IDS);
          break;
        }
      }
      setBusy(false);
      return problem
        ? { ok: false as const, failure: problem }
        : { ok: true as const, data: total };
    },
    [follow],
  );
  return { suggest, busy };
}
