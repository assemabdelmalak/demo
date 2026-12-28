import { type Currency, type ImportedPage } from '@radd/shared';

import { type AiCall, type AiFailure, Asker, failed } from '../client/ask.js';
import {
  ANSWER_FAILURES,
  type LlmClient,
  type LlmContent,
  LlmError,
} from '../client/llm-client.js';
import { type AiRouteConfig } from '../client/routes.js';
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

export type PageCall = AiCall;

export type PageReading = { calls: PageCall[] } & (
  { outcome: 'read'; page: ImportedPage; model: string } | AiFailure
);

const pageContent = (page: MenuPageInput): readonly LlmContent[] =>
  page.kind === 'photo'
    ? [
        { type: 'image', mediaType: 'image/jpeg', data: page.jpeg },
        { type: 'text', text: PHOTO_REQUEST },
      ]
    : [{ type: 'text', text: tableRequest(page.csv) }];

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
  const reader = new Asker(options);
  const { calls } = reader;
  const content = pageContent(options.page);
  const context = { currencyHint: options.currencyHint };
  const [first, second] = await Promise.allSettled([
    reader.ask(
      options.again ? 'import.reread' : 'import.read',
      READ_PAGE_SYSTEM,
      content,
      menuPageAnswer,
    ),
    options.secondReader === false
      ? null
      : reader.ask('import.check', CHECK_PRICES_SYSTEM, content, priceCheckAnswer),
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

  const again = await reader.ask('import.reread', READ_PAGE_SYSTEM, content, menuPageAnswer);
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
