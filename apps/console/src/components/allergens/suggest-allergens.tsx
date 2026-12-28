'use client';

import { Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Alert, Button } from '@radd/ui';

import { useSuggestions } from './use-suggestions';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type SuggestionResult } from '@/lib/allergens';
import { type Failure, failureMessage, isCode } from '@/lib/auth-errors';

type Outcome = { result: SuggestionResult } | { failure: Failure };

/**
 * "Suggest allergens" (P6-T05, ADR-080, ALLERGEN_SAFETY §3.2), on the allergens page and in the dish
 * drawer. What comes back are suggestions to tap; nothing is chosen for the owner, and the words beside
 * the button say that no suggestion proves nothing.
 */
export function SuggestAllergens({
  restaurantId,
  itemIds,
  label,
  blocked = null,
  onDone,
}: {
  restaurantId: string;
  itemIds: readonly string[];
  label: string;
  /** Why it cannot be asked now. */
  blocked?: string | null;
  /** Suggestions were kept: read them. */
  onDone: () => Promise<void>;
}) {
  const t = useTranslations('allergens.suggest');
  const tFailure = useTranslations('suggestionFailure');
  const tErrors = useTranslations('errors');
  const signedOut = useSignedOutRedirect();
  const { suggest, busy } = useSuggestions(restaurantId);
  const [asked, setAsked] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const hintId = useId();
  const disabled = busy || blocked !== null || itemIds.length === 0;

  const ask = async () => {
    if (disabled) return;
    setOutcome(null);
    setAsked(itemIds.length);
    const answer = await suggest(itemIds);
    // The page was left.
    if (!answer) return;
    if (!answer.ok) {
      if (!signedOut(answer.failure)) setOutcome({ failure: answer.failure });
      return;
    }
    await onDone();
    setOutcome({ result: answer.data });
  };

  const failureText = (failure: Failure): string => {
    if (isCode(failure, 'AI_DISABLED')) return tFailure('ai_off');
    if (isCode(failure, 'SUGGESTIONS_IN_PROGRESS')) return t('inProgress');
    const { key, values } = failureMessage(failure);
    return tErrors(key, values);
  };

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary"
        className="h-auto self-start py-2 text-start aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled={disabled}
        aria-describedby={hintId}
        onClick={() => void ask()}
      >
        <Sparkles aria-hidden="true" />
        {label}
      </Button>
      <p id={hintId} className="text-small text-muted">
        {blocked ?? t('hint')}
      </p>
      <div role="status" className="text-small">
        {busy ? t('running', { count: asked }) : null}
        {outcome && 'result' in outcome && outcome.result.dishes > 0
          ? t('done', {
              suggestions: outcome.result.suggestions,
              dishes: outcome.result.dishes,
            })
          : null}
      </div>
      {outcome && 'failure' in outcome ? (
        <Alert tone="info">{failureText(outcome.failure)}</Alert>
      ) : null}
      {outcome && 'result' in outcome && outcome.result.left > 0 ? (
        <Alert tone="info">
          {t('left', { count: outcome.result.left })}{' '}
          {outcome.result.failure ? tFailure(outcome.result.failure) : t('tryAgain')}
        </Alert>
      ) : null}
    </div>
  );
}
