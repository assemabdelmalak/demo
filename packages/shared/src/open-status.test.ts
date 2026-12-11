import { describe, expect, it } from 'vitest';

import { openStatusAt } from './open-status.js';
import { type OpeningHours } from './opening-hours.js';

// 2026-12-09 is a Wednesday (day 3). Beirut is UTC+2 in December.
const beirut = (local: string) => new Date(`${local}+02:00`);
const TZ = 'Asia/Beirut';

const everyDay = (open: string, close: string): OpeningHours =>
  [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open, close }));

describe('openStatusAt', () => {
  it('is null when the restaurant has entered no opening hours', () => {
    expect(openStatusAt([], TZ, beirut('2026-12-09T12:00:00'))).toBeNull();
  });

  it('is open until the closing time of the current opening', () => {
    expect(openStatusAt(everyDay('12:00', '23:30'), TZ, beirut('2026-12-09T12:00:00'))).toEqual({
      isOpen: true,
      closesAt: '23:30',
      opensAt: null,
    });
  });

  it('closes at the closing minute itself and names the next opening', () => {
    expect(openStatusAt(everyDay('12:00', '23:30'), TZ, beirut('2026-12-09T23:30:00'))).toEqual({
      isOpen: false,
      closesAt: null,
      opensAt: { day: 4, time: '12:00' },
    });
  });

  it('names a later opening the same day before it starts', () => {
    expect(openStatusAt(everyDay('12:00', '23:30'), TZ, beirut('2026-12-09T09:15:00'))).toEqual({
      isOpen: false,
      closesAt: null,
      opensAt: { day: 3, time: '12:00' },
    });
  });

  it('stays open past midnight on the next day', () => {
    const hours: OpeningHours = [{ day: 2, open: '18:00', close: '02:00' }];
    // Wednesday 01:00 still belongs to Tuesday's opening.
    expect(openStatusAt(hours, TZ, beirut('2026-12-09T01:00:00'))).toEqual({
      isOpen: true,
      closesAt: '02:00',
      opensAt: null,
    });
    // A week later is the next Tuesday evening.
    expect(openStatusAt(hours, TZ, beirut('2026-12-09T02:00:00'))?.opensAt).toEqual({
      day: 2,
      time: '18:00',
    });
  });

  it('follows a Saturday-night opening into Sunday morning', () => {
    const hours: OpeningHours = [{ day: 6, open: '20:00', close: '03:00' }];
    // 2026-12-13 is a Sunday.
    expect(openStatusAt(hours, TZ, beirut('2026-12-13T02:59:00'))).toEqual({
      isOpen: true,
      closesAt: '03:00',
      opensAt: null,
    });
  });

  it('runs back-to-back openings together', () => {
    const hours: OpeningHours = [
      { day: 3, open: '12:00', close: '15:00' },
      { day: 3, open: '15:00', close: '23:00' },
    ];
    expect(openStatusAt(hours, TZ, beirut('2026-12-09T13:00:00'))?.closesAt).toBe('23:00');
  });

  it('leaves a closed minute closed and has no closing time when nothing closes', () => {
    // 06:00 to 05:59 the next day leaves one minute closed each day.
    expect(openStatusAt(everyDay('06:00', '05:59'), TZ, beirut('2026-12-09T05:59:00'))).toEqual({
      isOpen: false,
      closesAt: null,
      opensAt: { day: 3, time: '06:00' },
    });
    const roundTheClock: OpeningHours = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [
      { day, open: '00:00', close: '12:00' },
      { day, open: '12:00', close: '00:00' },
    ]);
    expect(openStatusAt(roundTheClock, TZ, beirut('2026-12-09T10:00:00'))).toEqual({
      isOpen: true,
      closesAt: null,
      opensAt: null,
    });
  });

  it('uses the restaurant clock, not the server clock', () => {
    // 10:30 UTC is 12:30 in Beirut (open) and 05:30 in New York (closed).
    const at = new Date('2026-12-09T10:30:00Z');
    expect(openStatusAt(everyDay('12:00', '23:30'), 'Asia/Beirut', at)?.isOpen).toBe(true);
    expect(openStatusAt(everyDay('12:00', '23:30'), 'America/New_York', at)?.isOpen).toBe(false);
  });
});
