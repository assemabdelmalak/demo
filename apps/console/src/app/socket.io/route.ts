import { relaySocketCall } from '@/lib/socket-relay.server';

/** A shared tablet's live connection, through the console's address (ADR-060). */
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return relaySocketCall(request);
}

export function POST(request: Request) {
  return relaySocketCall(request);
}
