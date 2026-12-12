import { describe, expect, it } from 'vitest';

import { statusParts } from './status-line';

describe('statusParts', () => {
  it('names the table and when the restaurant closes', () => {
    expect(statusParts({ isOpen: true, closesAt: '23:30', opensAt: null }, '12')).toEqual([
      { key: 'table', values: { label: '12' } },
      { key: 'openUntil', values: { time: '23:30' } },
    ]);
  });

  it('says "open now" for a restaurant open round the clock', () => {
    expect(statusParts({ isOpen: true, closesAt: null, opensAt: null })).toEqual([
      { key: 'openNow' },
    ]);
  });

  it('says closed, browsing only, while the menu still shows', () => {
    expect(
      statusParts({ isOpen: false, closesAt: null, opensAt: { day: 1, time: '12:00' } }, 'T3'),
    ).toEqual([{ key: 'table', values: { label: 'T3' } }, { key: 'closed' }]);
  });

  it('says nothing about opening when the restaurant entered no hours', () => {
    expect(statusParts(null, '12')).toEqual([{ key: 'table', values: { label: '12' } }]);
    expect(statusParts(null)).toEqual([]);
  });
});
