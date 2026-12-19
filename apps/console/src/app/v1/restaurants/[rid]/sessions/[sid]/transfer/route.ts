import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet moving the table to a free one, through the console's own address (P4-T09.b). */
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ rid: string; sid: string }> },
) {
  const { rid, sid } = await params;
  return relayDeviceCall(request, {
    kind: 'session',
    restaurantId: rid,
    sessionId: sid,
    action: 'transfer',
  });
}
