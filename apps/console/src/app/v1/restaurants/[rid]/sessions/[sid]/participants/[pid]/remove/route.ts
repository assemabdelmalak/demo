import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet taking someone off the table, through the console's own address (P4-T12). */
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ rid: string; sid: string; pid: string }> },
) {
  const { rid, sid, pid } = await params;
  return relayDeviceCall(request, {
    kind: 'person',
    restaurantId: rid,
    sessionId: sid,
    participantId: pid,
    action: 'remove',
  });
}
