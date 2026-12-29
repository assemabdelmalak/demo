import { type Logger } from '@nestjs/common';

import { type AiCall, type AiFailure, type AiOffReason } from '@radd/ai';
import { type ImportUsage } from '@radd/db';
import { type ImportFailure, type ImportPageFailure, type AiRunFailure } from '@radd/shared';

/** What the owner is told when AI may not be used; the exact reason is in the log. */
export const OFF: Record<AiOffReason, ImportFailure & ImportPageFailure & AiRunFailure> = {
  switched_off: 'ai_off',
  organization_off: 'ai_off',
  no_key: 'ai_not_set_up',
  no_price: 'ai_not_set_up',
  limit_reached: 'ai_limit_reached',
  organization_limit_reached: 'ai_limit_reached',
  spend_unknown: 'ai_unavailable',
};

/** Why AI left something out, in the owner's terms. */
export function runFailure(failure: AiFailure): AiRunFailure {
  if (failure.outcome === 'off') return OFF[failure.reason];
  if (failure.failure === 'account') return 'ai_not_set_up';
  return failure.temporary ? 'ai_unavailable' : 'unusable_answer';
}

export function totalOf(calls: readonly AiCall[]): ImportUsage {
  const sum = (pick: (call: AiCall) => number | null | undefined) =>
    calls.reduce((total, call) => total + (pick(call) ?? 0), 0);
  return {
    inputTokens: sum(({ usage }) => usage?.inputTokens),
    outputTokens: sum(({ usage }) => usage?.outputTokens),
    cacheReadTokens: sum(({ usage }) => usage?.cacheReadTokens),
    cacheWriteTokens: sum(({ usage }) => usage?.cacheWriteTokens),
    costMicros: sum(({ costMicros }) => costMicros),
    costUnknown: calls.some(({ costMicros }) => costMicros === null),
  };
}

/** One line for each call: what it was about by ID, what it cost, how it ended; no word of a menu. */
export function logAiCalls(
  logger: Logger,
  about: Record<string, string>,
  calls: readonly AiCall[],
): void {
  for (const { feature, model, ms, costMicros, failure, reason, requestId } of calls) {
    const line = { ...about, feature, model, ms, costMicros, failure, reason, requestId };
    if (failure) logger.warn(line, 'an AI call failed');
    else logger.log(line, 'an AI call');
  }
}
