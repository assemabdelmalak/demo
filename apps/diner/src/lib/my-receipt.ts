import { myReceiptSchema } from '@radd/shared';

/** The phone's own receipt (P5-T04.b, ADR-073): its page, none (yet), or it could not be read. */
export type MyReceiptRead = { kind: 'page'; path: string } | { kind: 'none' } | { kind: 'failed' };

const RECEIPT_PATH = /^\/receipt\/[A-Za-z0-9_-]+$/;

/**
 * The page a receipt link opens, on the address this phone is already using: the link itself holds
 * the menu's public address, which a phone on the restaurant's own network may not reach. Null for
 * a link to anywhere else.
 */
export function receiptPath(link: string): string | null {
  try {
    const { pathname } = new URL(link);
    return RECEIPT_PATH.test(pathname) ? pathname : null;
  } catch {
    return null;
  }
}

/**
 * `GET /v1/public/sessions/{sid}/receipt`: this phone's receipt once its person's part is paid, and
 * after the table closed too. The participant token and the device cookie travel as cookies.
 */
export async function readMyReceipt(
  apiUrl: string,
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MyReceiptRead> {
  try {
    const res = await fetchImpl(
      `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/receipt`,
      { credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' } },
    );
    if (!res.ok) return { kind: 'failed' };
    const parsed = myReceiptSchema.safeParse(await res.json());
    if (!parsed.success) return { kind: 'failed' };
    if (parsed.data.receiptUrl === null) return { kind: 'none' };
    const path = receiptPath(parsed.data.receiptUrl);
    return path ? { kind: 'page', path } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}
