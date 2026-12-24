import { describe, expect, it } from 'vitest';

import {
  businessDayOf,
  businessDayRange,
  dailyReportQuerySchema,
  localDateTime,
} from './report.js';

const BEIRUT = 'Asia/Beirut';
const at = (iso: string) => new Date(iso);

describe('the business day (P5-T05.a, ADR-074)', () => {
  it('runs from 05:00 to 05:00 on the restaurant’s clock', () => {
    const { from, to } = businessDayRange('2026-12-24', BEIRUT);
    expect(from.toISOString()).toBe('2026-12-24T03:00:00.000Z');
    expect(to.toISOString()).toBe('2026-12-25T03:00:00.000Z');
    // In July the clock is three hours ahead.
    expect(businessDayRange('2026-07-01', BEIRUT).from.toISOString()).toBe(
      '2026-07-01T02:00:00.000Z',
    );
    expect(businessDayRange('2026-12-31', 'America/New_York').to.toISOString()).toBe(
      '2027-01-01T10:00:00.000Z',
    );
  });

  it('counts the small hours with the evening before', () => {
    // 01:30 on the 25th.
    expect(businessDayOf(at('2026-12-24T23:30:00.000Z'), BEIRUT)).toBe('2026-12-24');
    expect(businessDayOf(at('2026-12-25T02:59:59.999Z'), BEIRUT)).toBe('2026-12-24');
    expect(businessDayOf(at('2026-12-25T03:00:00.000Z'), BEIRUT)).toBe('2026-12-25');
    // 02:00 on the 1st of January.
    expect(businessDayOf(at('2027-01-01T00:00:00.000Z'), BEIRUT)).toBe('2026-12-31');
    // The same moment is another day elsewhere.
    expect(businessDayOf(at('2026-12-24T23:30:00.000Z'), 'Asia/Tokyo')).toBe('2026-12-25');
  });

  it.each([BEIRUT, 'Europe/Paris', 'America/New_York', 'Asia/Kathmandu', 'UTC'])(
    'puts every hour of a year in exactly one day, in %s',
    (timeZone) => {
      // Also across both changes of the clock, where a day has 23 or 25 hours.
      const start = Date.parse('2026-01-01T00:30:00.000Z');
      for (let hour = 0; hour < 366 * 24; hour += 1) {
        const moment = start + hour * 3_600_000;
        const { from, to } = businessDayRange(businessDayOf(new Date(moment), timeZone), timeZone);
        expect(from.getTime() <= moment && moment < to.getTime()).toBe(true);
        expect(localDateTime(from, timeZone).slice(11)).toBe('05:00');
      }
    },
  );

  it('writes a moment as the restaurant’s clock shows it', () => {
    expect(localDateTime(at('2026-12-24T22:05:09.000Z'), BEIRUT)).toBe('2026-12-25 00:05');
  });
});

describe('asking for a day', () => {
  it('takes a real date or none, and nothing else', () => {
    expect(dailyReportQuerySchema.parse({})).toEqual({});
    expect(dailyReportQuerySchema.parse({ date: '2028-02-29' })).toEqual({ date: '2028-02-29' });
    for (const date of [
      '',
      'today',
      '2026-02-30',
      '24-12-2026',
      '2026-12-24T10:00',
      '0001-01-01',
    ]) {
      expect(dailyReportQuerySchema.safeParse({ date }).success, date).toBe(false);
    }
    expect(dailyReportQuerySchema.safeParse({ day: '2026-12-24' }).success).toBe(false);
  });
});
