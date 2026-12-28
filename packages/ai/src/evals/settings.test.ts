import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { describe, expect, it } from 'vitest';

import { evalSettingsSchema, refuseLive } from './settings.js';

const example = parseEnv(
  readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8'),
);

describe('the settings of the accuracy tests (ADR-081)', () => {
  it('come from the variables the project ships with', () => {
    expect(evalSettingsSchema.parse(example)).toMatchObject({
      AI_MODEL_IMPORT: 'claude-sonnet-5-6',
      EVAL_BUDGET_USD: 5,
    });
  });

  it.each(['0', '-1', '51', 'lots', undefined])('refuse a budget of %s', (EVAL_BUDGET_USD) => {
    expect(evalSettingsSchema.safeParse({ ...example, EVAL_BUDGET_USD }).success).toBe(false);
  });
});

describe('refuseLive (ADR-081)', () => {
  const key = { ANTHROPIC_API_KEY: 'a-key' };

  it('allows a paid run with a key, on a computer or started by hand on GitHub', () => {
    expect(refuseLive(key)).toBeNull();
    expect(
      refuseLive({ ...key, GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch' }),
    ).toBeNull();
  });

  it.each(['push', 'pull_request', 'schedule', 'workflow_run', undefined])(
    'refuses one that %s started on GitHub',
    (GITHUB_EVENT_NAME) => {
      expect(refuseLive({ ...key, GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME })).toMatch(/by hand/);
    },
  );

  it('refuses without a key, and when AI is switched off', () => {
    expect(refuseLive({})).toMatch(/ANTHROPIC_API_KEY/);
    expect(refuseLive({ ANTHROPIC_API_KEY: '' })).toMatch(/ANTHROPIC_API_KEY/);
    expect(refuseLive({ ...key, AI_ENABLED: 'false' })).toMatch(/AI_ENABLED/);
  });
});
