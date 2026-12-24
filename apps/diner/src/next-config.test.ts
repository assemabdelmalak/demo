import { describe, expect, it } from 'vitest';

import config from '../next.config';

describe('Next config', () => {
  it('renders no trace meta tags, which would reveal the sampling decision (ADR-019)', () => {
    expect(config.experimental.clientTraceMetadata).toEqual([]);
  });

  it('formats precompiled messages, so the browser gets no message parser (P3-T08)', () => {
    expect(config.turbopack?.resolveAlias?.['use-intl/format-message']).toMatch(/format-only/);
  });

  it.each(['/preview/:path*', '/t/:path*', '/receipt/:path*'])(
    'gives %s no referrer, and no indexing, after the baseline',
    async (source) => {
      const rules = (await config.headers?.()) ?? [];
      const baseline = rules.findIndex((rule) => rule.source === '/:path*');
      const preview = rules.findIndex((rule) => rule.source === source);
      expect(baseline).toBeGreaterThanOrEqual(0);
      // Next applies matching rules in order; the later value of a header wins.
      expect(preview).toBeGreaterThan(baseline);
      const headers = Object.fromEntries(
        (rules[preview]?.headers ?? []).map((header) => [header.key, header.value]),
      );
      expect(headers['Referrer-Policy']).toBe('no-referrer');
      expect(headers['X-Robots-Tag']).toBe('noindex, nofollow');
    },
  );
});
