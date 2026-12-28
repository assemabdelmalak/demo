'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { MAX_ORDERED_IDS } from '@radd/shared';

import { useLoadSuggestionRun, useStartSuggestions } from './use-allergens-api';

import { addResults, type SuggestionResult } from '@/lib/allergens';
import { type Failure, type Result } from '@/lib/auth-errors';

const POLL_MS = 1_500;
/** A minute without an answer about a run: the owner is told, and the run goes on without us. */
const MAX_MISSED = 40;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const mayPass = ({ kind }: Failure) => kind === 'network' || kind === 'rate-limited';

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
      for (let missed = 0; here.current;) {
        await wait(POLL_MS);
        const run = await load(id);
        if (!run.ok) {
          missed += 1;
          if (!mayPass(run.failure) || missed > MAX_MISSED) return run;
          continue;
        }
        missed = 0;
        if (run.data.result) return { ok: true, data: run.data.result };
        if (run.data.status === 'failed') {
          return {
            ok: true,
            data: { dishes: 0, suggestions: 0, left: itemIds.length, failure: 'internal' },
          };
        }
      }
      return null;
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
