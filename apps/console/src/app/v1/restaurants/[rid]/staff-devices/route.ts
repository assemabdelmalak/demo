import { relayDeviceCall } from '@/lib/device-relay.server';

/**
 * Registers this browser as a shared tablet through the console's own address, so the device
 * cookie lands on the console's host (P2-T11.c, ADR-026). Listing tablets still goes to the API.
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  return relayDeviceCall(request, { kind: 'register', restaurantId: rid });
}
