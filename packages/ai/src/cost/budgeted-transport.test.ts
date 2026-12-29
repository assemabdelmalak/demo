import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { allergenAnswer } from '../allergens/allergen-answer.js';
import { createConfiguredLlmClient, DisabledLlmClient } from '../client/configured.js';
import { AiDisabledError, LlmError, type LlmRequest, NO_USAGE } from '../client/llm-client.js';
import { type MockAnswer, MOCK_USAGE, MockTransport } from '../client/mock.js';
import { StructuredLlmClient } from '../client/structured-client.js';
import { allergensRequest } from '../prompts/allergens.v1.js';
import { BudgetedTransport, type Reservation, type SpendLedger } from './budgeted-transport.js';

const Dish = z.object({ name: z.string() });
const ORG = '0193f0c0-0000-7000-8000-000000000001';
const PAGE: LlmRequest = {
  organizationId: ORG,
  feature: 'import.read',
  model: 'claude-sonnet-5-6',
  effort: 'medium',
  maxOutputTokens: 16_000,
  timeoutMs: 120_000,
  system: 'Copy the menu.',
  content: [{ type: 'text', text: 'page 1' }],
};
/** What `MOCK_USAGE` costs on this model. */
const MOCK_COST = 3_000n;

function ledger() {
  let holds = 0;
  return {
    reserve: vi.fn<SpendLedger['reserve']>(() =>
      Promise.resolve<Reservation>({ ok: true, holdId: `hold-${(holds += 1)}` }),
    ),
    settle: vi.fn<SpendLedger['settle']>(() => Promise.resolve()),
    onError: vi.fn<SpendLedger['onError']>(),
  };
}

function guarded(...answers: MockAnswer[]) {
  const left = [...answers];
  const transport = new MockTransport({ 'import.read': () => left.shift()! });
  const books = ledger();
  const client = new StructuredLlmClient(new BudgetedTransport(transport, books));
  const ask = (change: Partial<LlmRequest> = {}) =>
    client.createStructured({ ...PAGE, ...change }, Dish);
  return { transport, books, ask };
}

const caught = (call: Promise<unknown>) => call.catch((error: unknown) => error);

describe('BudgetedTransport', () => {
  it('sets the highest cost aside before the call and settles the real one after', async () => {
    const { ask, books, transport } = guarded({ data: { name: 'Fattoush' } });
    books.reserve.mockImplementation((request) => {
      expect(transport.calls).toHaveLength(0);
      expect(request).toMatchObject({
        organizationId: ORG,
        feature: 'import.read',
        model: 'claude-sonnet-5-6',
        timeoutMs: 120_000,
      });
      expect(request.maxCostMicros).toBeGreaterThan(160_000n);
      return Promise.resolve({ ok: true, holdId: 'hold-1' });
    });
    await expect(ask()).resolves.toMatchObject({ data: { name: 'Fattoush' } });
    expect(books.settle.mock.calls).toEqual([[ORG, 'hold-1', MOCK_COST]]);
  });

  it('pays for each attempt by itself, the second with twice the room', async () => {
    const { ask, books } = guarded({ fail: 'max_tokens' }, { data: { name: 'Fattoush' } });
    await ask();
    const [first, second] = books.reserve.mock.calls.map(([request]) => request.maxCostMicros);
    expect(second! - first!).toBe(160_000n);
    expect(books.settle.mock.calls).toEqual([
      [ORG, 'hold-1', MOCK_COST],
      [ORG, 'hold-2', MOCK_COST],
    ]);
  });

  it('gives the money back for a call that was refused before the model started', async () => {
    const { ask, books } = guarded({ fail: 'account' });
    expect(await caught(ask())).toBeInstanceOf(LlmError);
    expect(books.settle.mock.calls).toEqual([[ORG, 'hold-1', 0n]]);
  });

  it('keeps all of it when nobody knows what the call cost', async () => {
    const late = guarded({ fail: 'timeout' });
    expect(await caught(late.ask())).toMatchObject({ failure: 'timeout' });
    expect(late.books.settle.mock.calls).toEqual([[ORG, 'hold-1', null]]);

    // An error of our own says nothing about the bill either.
    const books = ledger();
    const broken = new BudgetedTransport({ send: () => Promise.reject(new Error('bug')) }, books);
    await expect(broken.send(PAGE, {})).rejects.toThrow('bug');
    expect(books.settle.mock.calls).toEqual([[ORG, 'hold-1', null]]);
  });

  it.each(['limit_reached', 'organization_limit_reached', 'organization_off'] as const)(
    'sends nothing when the ledger says %s',
    async (reason) => {
      const { ask, books, transport } = guarded();
      books.reserve.mockResolvedValue({ ok: false, reason });
      const error = await caught(ask());
      expect(error).toBeInstanceOf(AiDisabledError);
      expect(error).toMatchObject({
        code: 'AI_DISABLED',
        reason,
        temporary: false,
        usage: NO_USAGE,
      });
      expect(transport.calls).toHaveLength(0);
      expect(books.settle).not.toHaveBeenCalled();
    },
  );

  it('sends nothing when the spending cannot be read, and says that later may work', async () => {
    const { ask, books, transport } = guarded();
    const down = new Error('no database');
    books.reserve.mockRejectedValue(down);
    expect(await caught(ask())).toMatchObject({ reason: 'spend_unknown', temporary: true });
    expect(transport.calls).toHaveLength(0);
    expect(books.onError.mock.calls).toEqual([[down, 'reserve']]);
  });

  it('sends nothing to a model without a price', async () => {
    const { ask, books, transport } = guarded();
    expect(await caught(ask({ model: 'claude-next' }))).toMatchObject({ reason: 'no_price' });
    expect(books.reserve).not.toHaveBeenCalled();
    expect(transport.calls).toHaveLength(0);
  });

  it('still hands over an answer that was paid for when it cannot be settled', async () => {
    const { ask, books } = guarded({ data: { name: 'Fattoush' } });
    const down = new Error('no database');
    books.settle.mockRejectedValue(down);
    await expect(ask()).resolves.toMatchObject({ data: { name: 'Fattoush' } });
    expect(books.onError.mock.calls).toEqual([[down, 'settle']]);
  });

  it('reports what the first attempt cost when the limit stops the second', async () => {
    const { ask, books } = guarded({ fail: 'refusal' });
    books.reserve
      .mockResolvedValueOnce({ ok: true, holdId: 'hold-1' })
      .mockResolvedValueOnce({ ok: false, reason: 'limit_reached' });
    expect(await caught(ask())).toMatchObject({ reason: 'limit_reached', usage: MOCK_USAGE });
  });
});

describe('createConfiguredLlmClient', () => {
  // Not a real key; assembled so that no scanner takes it for one.
  const ANTHROPIC_API_KEY = ['sk', 'ant', 'test'].join('-');
  const on = { AI_ENABLED: true, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY } as const;

  it.each([
    ['switched_off', { ...on, AI_ENABLED: false }],
    ['switched_off', { ...on, AI_ENABLED: false, AI_PROVIDER: 'mock' }],
    ['no_key', { ...on, ANTHROPIC_API_KEY: undefined }],
    ['no_key', { ...on, ANTHROPIC_API_KEY: '' }],
  ] as const)('answers every call with "%s"', async (reason, config) => {
    // A key in the machine's own environment changes nothing.
    vi.stubEnv('ANTHROPIC_API_KEY', ANTHROPIC_API_KEY);
    const books = ledger();
    const client = createConfiguredLlmClient(config, books);
    vi.unstubAllEnvs();
    expect(client).toBeInstanceOf(DisabledLlmClient);
    expect(await caught(client.createStructured(PAGE, Dish))).toMatchObject({
      code: 'AI_DISABLED',
      reason,
    });
    expect(books.reserve).not.toHaveBeenCalled();
  });

  it('puts the money guard in front of the provider and of the stand-in', async () => {
    for (const AI_PROVIDER of ['anthropic', 'mock'] as const) {
      const books = ledger();
      books.reserve.mockResolvedValue({ ok: false, reason: 'limit_reached' });
      const client = createConfiguredLlmClient({ ...on, AI_PROVIDER }, books);
      expect(await caught(client.createStructured(PAGE, Dish))).toMatchObject({
        reason: 'limit_reached',
      });
      expect(books.reserve).toHaveBeenCalledOnce();
    }
  });

  it('needs no key for the stand-in', async () => {
    const client = createConfiguredLlmClient({ AI_ENABLED: true, AI_PROVIDER: 'mock' }, ledger());
    const text = allergensRequest([{ id: '1', name: { en: 'Hummus with tahini' } }]);
    const request = {
      ...PAGE,
      feature: 'allergens.suggest' as const,
      content: [{ type: 'text' as const, text }],
    };
    await expect(client.createStructured(request, allergenAnswer)).resolves.toMatchObject({
      data: { dishes: [{ id: '1', suggestions: [{ allergen: 'sesame', status: 'contains' }] }] },
    });
  });
});
