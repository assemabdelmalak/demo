import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet reading the menu staff add from, through the console's own address (P4-T09.b). */
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  return relayDeviceCall(request, { kind: 'staff-menu', restaurantId: rid });
}
