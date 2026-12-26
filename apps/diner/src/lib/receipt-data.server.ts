import { cache } from 'react';

import { type Receipt, receiptSchema } from '@radd/shared';

import { serverApiClient } from '@/lib/api.server';
import { isReceiptToken } from '@/lib/receipt';

/**
 * One person's receipt by its link's token, or null when it opens nothing: made up, changed, or
 * past its 30 days (the API says the same for all of them). Read fresh on every visit and never
 * kept, since it changes while the table is open; once per page request (`cache`).
 */
export const getReceipt = cache(async (token: string): Promise<Receipt | null> => {
  if (!isReceiptToken(token)) return null;
  const api = await serverApiClient();
  const { data, response } = await api.GET('/v1/public/receipts/{token}', {
    params: { path: { token } },
    cache: 'no-store',
  });
  if (response.status === 404) return null;
  if (!data) throw new Error(`The receipt could not be read (${String(response.status)})`);
  return receiptSchema.parse(data);
});
