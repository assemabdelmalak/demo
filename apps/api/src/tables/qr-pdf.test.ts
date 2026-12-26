import { describe, expect, it } from 'vitest';

import { renderQrPdf } from './qr-pdf';

describe('the printed table tents (P2-T10, ADR-043)', () => {
  it('draws a name or a label that starts with a soft hyphen (security review of Phase 5, L5)', async () => {
    const pdf = await renderQrPdf({
      layout: 'a6',
      restaurantName: { en: '\u00ADBeit Tayta', ar: '\u00ADبيت تيتا' },
      dinerPublicUrl: 'https://menu.example',
      tables: [{ label: '\u00AD5', qrToken: 'abcdefghjkmn' }],
    });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
