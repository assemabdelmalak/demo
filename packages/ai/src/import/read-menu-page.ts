import { type z } from 'zod';

import { type Currency, type ImportedPage } from '@radd/shared';

import {
  AiDisabledError,
  type AiFeature,
  type AiOffReason,
  ANSWER_FAILURES,
  type LlmClient,
  type LlmContent,
  LlmError,
  type LlmFailure,
  type LlmUsage,
} from '../client/llm-client.js';
import { aiRoute, type AiRouteConfig } from '../client/routes.js';
import { costMicros } from '../cost/prices.js';
import {
  CHECK_PRICES_SYSTEM,
  PHOTO_REQUEST,
  READ_PAGE_SYSTEM,
  tableRequest,
} from '../prompts/import-page.v1.js';
import { isDifficult, toImportedPage } from './imported-page.js';
import { type MenuPageAnswer, menuPageAnswer, priceCheckAnswer } from './page-answer.js';

/** A photo of the page, or a part of a CSV menu (`csvParts`). */
export type MenuPageInput = { kind: 'photo'; jpeg: Uint8Array } | { kind: 'table'; csv: string };

export interface ReadMenuPageOptions {
  llm: LlmClient;
  config: AiRouteConfig;
  organizationId: string;
  page: MenuPageInput;
  /** What the owner said the prices are in. */
  currencyHint?: Currency | undefined;
  /** The owner asked for the page again: the stronger model reads it at once (ADR-078). */
  again?: boolean | undefined;
  /** `false` only in the accuracy tests, which measure what the second reader is worth (ADR-081). */
  secondReader?: boolean | undefined;
}

/** One question to one model: what it cost and how it ended, never what it said. */
export interface PageCall {
  feature: AiFeature;
  model: string;
  ms: number;
  /** Null when it may have been billed and nobody knows how much. */
  usage: LlmUsage | null;
  costMicros: number | null;
  /** Absent when it answered. */
  failure?: LlmFailure | 'off';
  reason?: string;
  requestId?: string;
}

export type PageReading = { calls: PageCall[] } & (
  | { outcome: 'read'; page: ImportedPage; model: string }
  /** No answer that can be used. `temporary`: the same page may be read later. */
  | { outcome: 'failed'; failure: LlmFailure; temporary: boolean }
  /** AI may not be used now; nothing is wrong with the page. */
  | { outcome: 'off'; reason: AiOffReason; temporary: boolean }
);

type Asked<T> = { data: T; model: string } | { error: AiDisabledError | LlmError };

class Reader {
  readonly calls: PageCall[] = [];
  private readonly content: readonly LlmContent[];

  constructor(private readonly options: ReadMenuPageOptions) {
    const { page } = options;
    this.content =
      page.kind === 'photo'
        ? [
            { type: 'image', mediaType: 'image/jpeg', data: page.jpeg },
            { type: 'text', text: PHOTO_REQUEST },
          ]
        : [{ type: 'text', text: tableRequest(page.csv) }];
  }

  async ask<T>(feature: AiFeature, system: string, schema: z.ZodType<T>): Promise<Asked<T>> {
    const { llm, config, organizationId } = this.options;
    const route = aiRoute(config, feature);
    const started = performance.now();
    const note = (model: string, usage: LlmUsage | null, ended: Partial<PageCall> = {}) => {
      const cost = usage && costMicros(route.model, usage);
      this.calls.push({
        feature,
        model,
        ms: Math.round(performance.now() - started),
        usage,
        costMicros: cost === null ? null : Number(cost),
        ...ended,
      });
    };
    try {
      const answer = await llm.createStructured(
        { ...route, organizationId, system, content: this.content },
        schema,
      );
      note(answer.model, answer.usage);
      return { data: answer.data, model: answer.model };
    } catch (error) {
      if (error instanceof AiDisabledError) {
        note(route.model, error.usage, { failure: 'off', reason: error.reason });
        return { error };
      }
      if (!(error instanceof LlmError)) throw error;
      const { failure, reason, requestId } = error;
      note(error.model, error.usage, {
        failure,
        ...(reason ? { reason } : {}),
        ...(requestId ? { requestId } : {}),
      });
      return { error };
    }
  }
}

const isAnswerFailure = (error: unknown): boolean =>
  error instanceof LlmError && (ANSWER_FAILURES as readonly string[]).includes(error.failure);

/**
 * Reads one page (ADR-077): one model copies it, another copies only names and prices at the same
 * time, and code compares them and flags what looks wrong. A handwritten page, one with many
 * unclear dishes, or one the first model gave no usable answer for is read again by the stronger
 * model. A page the owner asked for again goes to the stronger one alone, beside the same second
 * reader. The models have no tools, so whatever a page says, all it can become is this result.
 */
export async function readMenuPage(options: ReadMenuPageOptions): Promise<PageReading> {
  const reader = new Reader(options);
  const { calls } = reader;
  const context = { currencyHint: options.currencyHint };
  const [first, second] = await Promise.allSettled([
    reader.ask(options.again ? 'import.reread' : 'import.read', READ_PAGE_SYSTEM, menuPageAnswer),
    options.secondReader === false
      ? null
      : reader.ask('import.check', CHECK_PRICES_SYSTEM, priceCheckAnswer),
  ]);
  if (first.status === 'rejected') throw first.reason;
  if (second.status === 'rejected') throw second.reason;
  // Without its second reader a page is still useful: every dish says that it was read once.
  const check = second.value && 'data' in second.value ? second.value.data : null;
  const read = ({ data, model }: { data: MenuPageAnswer; model: string }) => ({
    page: toImportedPage(data, check, context),
    answer: data,
    model,
  });

  const opening = 'data' in first.value ? read(first.value) : undefined;
  if ('error' in first.value && !isAnswerFailure(first.value.error)) {
    return { calls, ...failed(first.value.error) };
  }
  // After a second look by the stronger model there is nobody else to ask.
  if (opening && (options.again || !isDifficult(opening.page, opening.answer))) {
    return { calls, outcome: 'read', page: opening.page, model: opening.model };
  }
  if (options.again && 'error' in first.value) return { calls, ...failed(first.value.error) };

  const again = await reader.ask('import.reread', READ_PAGE_SYSTEM, menuPageAnswer);
  const better = 'data' in again ? read(again) : undefined;
  // The stronger model's word counts, unless it found nothing where the first one did.
  const best =
    better && (better.page.categories.length > 0 || !opening?.page.categories.length)
      ? better
      : opening;
  if (best) return { calls, outcome: 'read', page: best.page, model: best.model };
  if ('error' in again) return { calls, ...failed(again.error) };
  throw new Error('a page reading ended without a result');
}

function failed(error: AiDisabledError | LlmError) {
  return error instanceof AiDisabledError
    ? { outcome: 'off' as const, reason: error.reason, temporary: error.temporary }
    : { outcome: 'failed' as const, failure: error.failure, temporary: error.temporary };
}
