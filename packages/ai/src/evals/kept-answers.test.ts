import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { type LlmRequest } from '../client/llm-client.js';
import { MockTransport } from '../client/mock.js';
import { StructuredLlmClient } from '../client/structured-client.js';
import { KeptAnswers } from './kept-answers.js';

const schema = z.object({ word: z.string() });
const request: LlmRequest = {
  organizationId: 'org',
  feature: 'import.read',
  model: 'claude-sonnet-5-6',
  effort: 'medium',
  maxOutputTokens: 1_000,
  timeoutMs: 1_000,
  system: 'Copy.',
  content: [{ type: 'image', mediaType: 'image/jpeg', data: new Uint8Array([1, 2]) }],
};

function setUp(answers = [{ data: { word: 'one' } }]) {
  let next = 0;
  const transport = new MockTransport({
    'import.read': () => answers[next++] ?? { data: { word: 'more' } },
  });
  return { transport, llm: new StructuredLlmClient(transport) };
}

describe('KeptAnswers (ADR-081)', () => {
  it('asks the same question once, also when it is asked twice at the same time', async () => {
    const { transport, llm } = setUp();
    const kept = new KeptAnswers(llm);
    const both = await Promise.all([
      kept.createStructured(request, schema),
      kept.createStructured({ ...request, timeoutMs: 9 }, schema),
    ]);
    expect(both.map(({ data }) => data.word)).toEqual(['one', 'one']);
    expect(transport.calls).toHaveLength(1);
  });

  it.each([
    ['model', { model: 'claude-sonnet-5-5' }],
    ['effort', { effort: 'low' as const }],
    ['prompt', { system: 'Copy it.' }],
    ['picture', { content: [{ ...request.content[0]!, data: new Uint8Array([1, 3]) }] }],
  ])('asks again for another %s', async (_, change) => {
    const { transport, llm } = setUp();
    const kept = new KeptAnswers(llm);
    await kept.createStructured(request, schema);
    await kept.createStructured({ ...request, ...change }, schema);
    expect(transport.calls).toHaveLength(2);
  });

  it('keeps no failure', async () => {
    const { llm } = setUp([{ fail: 'unavailable' }] as never);
    const kept = new KeptAnswers(llm);
    await expect(kept.createStructured(request, schema)).rejects.toThrow('unavailable');
    expect(await kept.toLines()).toBe('');
    expect((await kept.createStructured(request, schema)).data.word).toBe('more');
  });

  it('gives a run its answers back from lines, with their cost and time, without asking', async () => {
    const first = setUp();
    const paid = new KeptAnswers(first.llm);
    const answer = await paid.createStructured(request, schema);
    const lines = await paid.toLines();
    expect(lines.trim().split('\n')).toHaveLength(1);

    const second = setUp();
    const { llm, ms } = new KeptAnswers(second.llm, lines).forPage();
    expect(await llm.createStructured(request, schema)).toMatchObject({
      data: answer.data,
      usage: answer.usage,
    });
    expect(ms['import.read']).toBeGreaterThanOrEqual(0);
    expect(second.transport.calls).toHaveLength(0);
  });

  it('checks a kept answer like a new one', async () => {
    const paid = new KeptAnswers(setUp().llm);
    await paid.createStructured(request, schema);
    const lines = (await paid.toLines()).replace('"one"', '1');
    await expect(
      new KeptAnswers(setUp().llm, lines).createStructured(request, schema),
    ).rejects.toThrow();
  });
});
