import { relayDeviceCall } from '@/lib/device-relay.server';

/**
 * The kitchen display through the console's own address, for a shared tablet's PIN session,
 * whose device cookie the console's host keeps (P4-T10, ADR-026). Signed-in browsers call the API.
 * The station filter works on the tablet, so no query string is passed on.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  return relayDeviceCall(request, { kind: 'kitchen', restaurantId: rid });
}
