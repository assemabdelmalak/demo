import { uuidFromBytes } from './analytics';

/** Keep ordering usable on plain-HTTP LAN demos, where randomUUID is not exposed. */
export function orderRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return uuidFromBytes(crypto.getRandomValues(new Uint8Array(16)));
}
