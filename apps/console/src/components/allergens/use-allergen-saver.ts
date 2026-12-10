'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useSetDishAllergens } from './use-allergens-api';

import {
  type AllergenChange,
  type DishAllergens,
  mergeChange,
  type SetAllergensBody,
} from '@/lib/allergens';
import { type Failure } from '@/lib/auth-errors';

/** How long a change waits for the next one before it is sent, so a run of taps is one save. */
const SETTLE_MS = 400;

export interface AllergenSaver {
  /** Queues a change to one allergen of a dish; it is sent once the taps settle. */
  queue: (itemId: string, change: AllergenChange) => void;
  /**
   * Sends whatever waits now and resolves once every save has answered, with each dish answered
   * meanwhile as saved, or null where its save failed.
   */
  flush: () => Promise<ReadonlyMap<string, DishAllergens | null>>;
  /** True while a change waits or a save is unanswered. */
  busy: boolean;
}

/**
 * Saves allergen statuses and notes as the owner makes them (ADR-039, T07.b section), for the
 * dish drawer's Allergens tab and the matrix. Changes to one dish made close together go as one
 * `PUT`; saves go one at a time, so they reach the API in the order they were made, and a dish's
 * answer is applied only once nothing newer for it waits, so the screen never steps back. Every
 * change is the owner's own choice; nothing is saved that they did not tap.
 */
export function useAllergenSaver(
  rid: string,
  handlers: {
    /** The dish as saved, once its last waiting change has answered. */
    onSaved: (dish: DishAllergens) => void;
    /** A save was refused or lost: the caller reloads the dish to show what is saved. */
    onFailed: (itemId: string, failure: Failure) => void;
  },
): AllergenSaver {
  const put = useSetDishAllergens(rid);
  const waiting = useRef(new Map<string, SetAllergensBody>());
  const unanswered = useRef(new Map<string, number>());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One map per flush still waiting, collecting the answers that arrive until it resolves.
  const collectors = useRef(new Set<Map<string, DishAllergens | null>>());
  const latest = useRef(handlers);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    latest.current = handlers;
  });

  const settle = useCallback(() => {
    const idle =
      waiting.current.size === 0 && [...unanswered.current.values()].every((n) => n === 0);
    setBusy(!idle);
  }, []);

  const sendAll = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const bodies = [...waiting.current];
    waiting.current.clear();
    for (const [id, body] of bodies) {
      unanswered.current.set(id, (unanswered.current.get(id) ?? 0) + 1);
      chain.current = chain.current.then(async () => {
        const result = await put({ id, body });
        const left = (unanswered.current.get(id) ?? 1) - 1;
        unanswered.current.set(id, left);
        for (const answers of collectors.current) answers.set(id, result.ok ? result.data : null);
        if (!result.ok) {
          latest.current.onFailed(id, result.failure);
        } else if (left === 0 && !waiting.current.has(id)) {
          latest.current.onSaved(result.data);
        }
        settle();
      });
    }
    settle();
    const answers = new Map<string, DishAllergens | null>();
    collectors.current.add(answers);
    return chain.current.then(() => {
      collectors.current.delete(answers);
      return answers;
    });
  }, [put, settle]);

  const queue = useCallback(
    (itemId: string, change: AllergenChange) => {
      waiting.current.set(itemId, mergeChange(waiting.current.get(itemId), change));
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => void sendAll(), SETTLE_MS);
      setBusy(true);
    },
    [sendAll],
  );

  // Leaving the screen sends what waits rather than dropping a choice the owner made.
  useEffect(
    () => () => {
      if (waiting.current.size > 0) void sendAll();
    },
    [sendAll],
  );

  return { queue, flush: sendAll, busy };
}
