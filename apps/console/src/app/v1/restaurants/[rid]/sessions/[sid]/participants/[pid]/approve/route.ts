import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet letting in someone waiting at a locked table, through the console's own address (ADR-059). */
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
    action: 'approve',
  });
}
