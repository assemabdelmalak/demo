import { relayDeviceCall } from '@/lib/device-relay.server';

/** A floor tablet marking a ready dish served, through the console (P4-T10). */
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
    action: 'served',
  });
}
