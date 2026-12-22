import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet's change to a pending line, through the console's own address (P4-T09.a). */
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ rid: string; id: string }> },
) {
  const { rid, id } = await params;
  return relayDeviceCall(request, { kind: 'line', restaurantId: rid, itemId: id });
}
