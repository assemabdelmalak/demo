import {
  type AiFeature,
  type AnswerFailure,
  type CallFailure,
  CALL_FAILURES,
  type JsonSchema,
  LlmError,
  type LlmReply,
  type LlmRequest,
  type LlmTransport,
  type LlmUsage,
  NO_USAGE,
} from './llm-client.js';

/** An answer as data or as the raw text the model wrote, or the way the call fails. */
export type MockAnswer = (
  | { data: unknown }
  | { text: string }
  | { fail: Exclude<AnswerFailure, 'invalid_answer' | 'unexpected_stop'> | CallFailure }
) & { usage?: LlmUsage };

export type MockAnswers = Partial<
  Record<AiFeature, (request: LlmRequest) => MockAnswer | Promise<MockAnswer>>
>;

/** Every answer costs something, so that code which forgets to count it fails its test. */
export const MOCK_USAGE: LlmUsage = { ...NO_USAGE, inputTokens: 1_000, outputTokens: 100 };

const isCallFailure = (failure: string): failure is CallFailure =>
  (CALL_FAILURES as readonly string[]).includes(failure);

/**
 * The stand-in for the model: scripted answers, no network, no key and no cost. It sits where
 * the real provider does, so its answers pass the same checks and get the same second try.
 */
export class MockTransport implements LlmTransport {
  /** Every attempt, in order. */
  readonly calls: { request: LlmRequest; schema: JsonSchema }[] = [];

  constructor(private readonly answers: MockAnswers) {}

  async send(request: LlmRequest, schema: JsonSchema): Promise<LlmReply> {
    this.calls.push({ request, schema });
    const answer = this.answers[request.feature];
    if (!answer) throw new Error(`The stand-in has no answer for ${request.feature}`);
    const given = await answer(request);
    const usage = given.usage ?? MOCK_USAGE;
    const reply = { model: request.model, usage, requestId: `mock_${this.calls.length}` };
    if (!('fail' in given)) {
      const text = 'text' in given ? given.text : JSON.stringify(given.data);
      return { ...reply, stopReason: 'end_turn', text };
    }
    if (isCallFailure(given.fail)) {
      throw new LlmError(given.fail, {
        feature: request.feature,
        model: request.model,
        attempts: 1,
        usage: given.fail === 'timeout' ? null : (given.usage ?? NO_USAGE),
      });
    }
    return { ...reply, stopReason: given.fail, text: '' };
  }
}

/** What stands between a request's own `<tag>` lines, for a stand-in that answers from it. */
export function betweenTags({ content: [part] }: LlmRequest, tag: string): string | undefined {
  if (part?.type !== 'text') return undefined;
  const open = `<${tag}>\n`;
  const start = part.text.indexOf(open);
  const end = part.text.lastIndexOf(`\n</${tag}>`);
  return start < 0 || end < start + open.length
    ? undefined
    : part.text.slice(start + open.length, end);
}
