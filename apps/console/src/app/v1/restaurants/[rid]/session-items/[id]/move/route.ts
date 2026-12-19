import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet moving a line to someone else, through the console's own address (P4-T09.b). */
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ rid: string; id: string }> },
) {
  const { rid, id } = await params;
  return relayDeviceCall(request, {
    kind: 'line-action',
    restaurantId: rid,
    itemId: id,
    action: 'move',
  });
}
