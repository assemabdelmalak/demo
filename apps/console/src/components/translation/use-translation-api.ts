'use client';

import { useCallback } from 'react';

import { type components } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';
import { type AcceptTranslationInput } from '@radd/shared';

import { type Result, runApi } from '@/lib/auth-errors';
import { type TranslationMarks, type TranslationRun } from '@/lib/translations';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type TranslateBody = components['schemas']['TranslateMenuDto'];
type GlossaryBody = components['schemas']['GlossaryInputDto'];

/** Has AI fill what is empty (ADR-079); the answer is the run to follow. */
export function useStartTranslation(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: TranslateBody, key): Promise<Result<TranslationRun>> =>
    runApi(() =>
      api.POST('/v1/restaurants/{rid}/translate', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useLoadTranslationRun(rid: string) {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<TranslationRun>> =>
      runApi(() =>
        api.GET('/v1/restaurants/{rid}/translate/{id}', { params: { path: { rid, id } } }),
      ),
    [api, rid],
  );
}

/** "Looks right", with the words that were read. */
export function useAcceptTranslation(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation(
    (
      { of, id, locale, seen }: AcceptTranslationInput,
      key,
    ): Promise<Result<{ translationMeta: TranslationMarks }>> =>
      runApi(() =>
        api.POST('/v1/restaurants/{rid}/translate/accept', {
          params: { path: { rid }, header: { 'idempotency-key': key } },
          body: {
            of,
            id,
            locale,
            seen: Object.fromEntries(
              Object.entries(seen).map(([field, words]) => [field, [...words]]),
            ),
          },
        }),
      ),
  );
}

/** The whole glossary, replaced. */
export function useSaveGlossary(rid: string) {
  const api = useApiClient();
  return useIdempotentMutation((body: GlossaryBody, key) =>
    runApi(() =>
      api.PUT('/v1/restaurants/{rid}/glossary', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}
