import { relayDeviceCall } from '@/lib/device-relay.server';

/**
 * The live floor through the console's own address, for a shared tablet's PIN session, whose
 * device cookie the console's host keeps (P4-T09.a, ADR-026). Signed-in browsers call the API.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  return relayDeviceCall(request, { kind: 'live', restaurantId: rid });
}
