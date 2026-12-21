/**
 * A fresh `Idempotency-Key` (a UUID v4) for a console write. Browsers offer `crypto.randomUUID()`
 * only on HTTPS and `localhost`, so a staff or kitchen tablet that opens a local demo by the
 * computer's plain-HTTP network address would have none and could save nothing; there the key is
 * made from 16 bytes of `crypto.getRandomValues()`, which every browser offers (as the diner's
 * `orderRequestId`, PR #11).
 */
export function requestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return uuidV4FromBytes(crypto.getRandomValues(new Uint8Array(16)));
}

/** Formats 16 random bytes as a UUID v4, setting its version and variant bits. */
export function uuidV4FromBytes(bytes: Uint8Array): string {
  const b = Array.from(bytes.subarray(0, 16), (byte) => byte);
  while (b.length < 16) b.push(0);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = b.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
