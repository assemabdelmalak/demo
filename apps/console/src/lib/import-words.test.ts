import { describe, expect, it } from 'vitest';

import {
  IMPORT_DISH_FLAGS,
  IMPORT_FAILURES,
  IMPORT_PAGE_FAILURES,
  IMPORT_PAGE_FLAGS,
  AI_RUN_FAILURES,
} from '@radd/shared';

import ar from '../../messages/ar.json';
import en from '../../messages/en.json';

describe('words for what a menu import says (ADR-077)', () => {
  it.each([
    ['en', en],
    ['ar', ar],
  ])('has one for every flag and failure, and none too many: %s', (_locale, messages) => {
    const words = messages.imports;
    expect(Object.keys(words.flags.dish).sort()).toEqual([...IMPORT_DISH_FLAGS].sort());
    expect(Object.keys(words.flags.page).sort()).toEqual([...IMPORT_PAGE_FLAGS].sort());
    expect(Object.keys(words.pageFailure).sort()).toEqual([...IMPORT_PAGE_FAILURES].sort());
    expect(Object.keys(words.failure).sort()).toEqual([...IMPORT_FAILURES].sort());
    expect(Object.keys(messages.translationFailure).sort()).toEqual([...AI_RUN_FAILURES].sort());
    expect(Object.keys(messages.suggestionFailure).sort()).toEqual([...AI_RUN_FAILURES].sort());
  });
});
