import { describe, expect, it } from 'vitest';

import { localeSourceOf } from './locale-source';

describe('localeSourceOf', () => {
  it('finds the restaurant behind a menu, dish, table, preview or receipt page', () => {
    expect(localeSourceOf('/r/beit-tayta')).toEqual({ kind: 'restaurant', slug: 'beit-tayta' });
    expect(localeSourceOf('/r/beit-tayta/d/0199f2a4-5b6c-7d8e-9f01-000000000900')).toEqual({
      kind: 'restaurant',
      slug: 'beit-tayta',
    });
    expect(localeSourceOf('/t/Ab_9-x')).toEqual({ kind: 'table', qrToken: 'Ab_9-x' });
    expect(localeSourceOf('/preview/tok')).toEqual({ kind: 'preview', token: 'tok' });
    expect(localeSourceOf('/receipt/tok')).toEqual({ kind: 'receipt', token: 'tok' });
  });

  it('decodes the segment as the page receives it', () => {
    expect(localeSourceOf('/r/caf%C3%A9')).toEqual({ kind: 'restaurant', slug: 'café' });
  });

  it('finds none on other pages, an empty segment or a broken encoding', () => {
    for (const path of [
      null,
      undefined,
      '',
      '/',
      '/privacy',
      '/offline',
      '/receipt',
      '/r',
      '/r/',
      '/t//x',
      '/r/%E0%A4%A',
    ]) {
      expect(localeSourceOf(path)).toBeNull();
    }
  });
});
