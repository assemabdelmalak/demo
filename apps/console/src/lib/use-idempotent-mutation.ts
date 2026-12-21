'use client';

import { useCallback, useEffect, useRef } from 'react';

import { type Failure, type Result } from './auth-errors';
import { requestKey } from './request-key';

/**
 * Idempotency keys for one form's writes (API §1, ADR-015), generalised from the onboarding form.
 *
 * One key per attempt: submitting the same input again after a lost or uncertain answer reuses
 * the key, so the API replays the first outcome instead of doing the work twice (two dishes, two
 * restaurants). A different input gets a new key, as the API would refuse the old key with a new
 * body (`422 IDEMPOTENCY_MISMATCH`). A success or a final 4xx ends the attempt: the next submit is
 * a new one, so a corrected form is checked afresh.
 */
export type Mutation<I, T> = (input: I, idempotencyKey: string) => Promise<Result<T>>;

/**
 * Outcomes after which the request may still have been carried out, or still be running, so a
 * retry must keep the key: no answer, a server error (a proxy's 502 can hide a completed write),
 * a timeout, "still running" and "too many requests". Other 4xx answers are final for the key.
 */
export function keepsKey(failure: Failure): boolean {
  switch (failure.kind) {
    case 'network':
    case 'rate-limited':
      return true;
    case 'code':
      return (
        failure.status >= 500 ||
        failure.status === 408 ||
        failure.code === 'IDEMPOTENCY_IN_PROGRESS'
      );
    case 'unknown':
      return failure.status === null || failure.status >= 500 || failure.status === 408;
  }
}

/** A stable fingerprint of a JSON-like input: object keys sorted, so field order cannot matter. */
export function fingerprint(input: unknown): string {
  return JSON.stringify(input, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : value,
  );
}

/** The pure core of `useIdempotentMutation`, so the key rules can be tested without React. */
export function idempotentMutation<I, T>(
  mutate: Mutation<I, T>,
  newKey: () => string = requestKey,
): (input: I) => Promise<Result<T>> {
  let attempt: { fingerprint: string; key: string } | null = null;
  return async (input) => {
    const print = fingerprint(input);
    if (attempt?.fingerprint !== print) attempt = { fingerprint: print, key: newKey() };
    const current = attempt;
    const result = await mutate(input, current.key);
    // A later submit may already have started a new attempt; only this one's outcome ends it.
    if ((result.ok || !keepsKey(result.failure)) && attempt === current) attempt = null;
    return result;
  };
}

/**
 * `idempotentMutation` for a component: the attempt survives re-renders, and the latest `mutate`
 * is used, so it may close over the component's props and state.
 */
export function useIdempotentMutation<I, T>(
  mutate: Mutation<I, T>,
): (input: I) => Promise<Result<T>> {
  const latest = useRef(mutate);
  useEffect(() => {
    latest.current = mutate;
  });
  const core = useRef<((input: I) => Promise<Result<T>>) | null>(null);
  return useCallback((input: I) => {
    core.current ??= idempotentMutation<I, T>((value, key) => latest.current(value, key));
    return core.current(input);
  }, []);
}
