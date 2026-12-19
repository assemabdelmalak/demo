import { describe, expect, it } from 'vitest';

import { LIVE_PRESENCE_PING_MS } from '@radd/api-client';
import { PRESENCE_PING_INTERVAL_MS } from '@radd/shared';

import { staffSocketTarget } from './staff-socket';

describe('staffSocketTarget', () => {
  const apiUrl = 'https://api.radd.test';
  const consoleOrigin = 'https://app.radd.test';

  it('sends a signed-in browser to the API, with WebSockets allowed', () => {
    expect(staffSocketTarget({ pinSession: false, apiUrl, consoleOrigin })).toEqual({
      baseUrl: apiUrl,
      options: {},
    });
  });

  it('sends a tablet’s PIN session through the console, polling only, with no trailing slash', () => {
    expect(staffSocketTarget({ pinSession: true, apiUrl, consoleOrigin })).toEqual({
      baseUrl: consoleOrigin,
      options: { transports: ['polling'], addTrailingSlash: false },
    });
  });
});

describe('the live client’s presence ping', () => {
  it('matches the interval the API expects', () => {
    expect(LIVE_PRESENCE_PING_MS).toBe(PRESENCE_PING_INTERVAL_MS);
  });
});
