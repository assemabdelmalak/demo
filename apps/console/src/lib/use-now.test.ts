import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { minutesSince } from './floor';
import { tickOf, useNow } from './use-now';

const OPENED_AT = '2026-12-28T17:00:00.000Z';
const at = (time: string) => Date.parse(`2026-12-28T${time}Z`);

function Seated({ renderedAt }: { renderedAt: number }) {
  return createElement('p', null, minutesSince(OPENED_AT, useNow(renderedAt)));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('useNow', () => {
  it("renders the page's own time, whatever the clock says a moment later", () => {
    vi.useFakeTimers({ now: at('17:01:00.050') });
    // The server made the page just before the minute turned; the clock has passed it since.
    const html = renderToString(createElement(Seated, { renderedAt: at('17:00:59.990') }));
    expect(html).toBe('<p>0</p>');
  });
});

describe('tickOf', () => {
  it('gives one value within a tick and never runs ahead of the clock', () => {
    expect(tickOf(at('17:01:14.999'))).toBe(at('17:01:00.000'));
    expect(tickOf(at('17:01:15.000'))).toBe(at('17:01:15.000'));
  });

  it('turns the minute exactly when the clock does', () => {
    expect(minutesSince(OPENED_AT, tickOf(at('17:00:59.999')))).toBe(0);
    expect(minutesSince(OPENED_AT, tickOf(at('17:01:00.000')))).toBe(1);
  });
});
