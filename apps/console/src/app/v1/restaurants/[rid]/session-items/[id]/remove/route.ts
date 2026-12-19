import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet taking a pending line off its order, through the console's own address (P4-T09.a). */
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ rid: string; id: string }> },
) {
  const { rid, id } = await params;
  return relayDeviceCall(request, { kind: 'remove-line', restaurantId: rid, itemId: id });
}
