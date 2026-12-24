import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet letting one person who asked for their own bill order again (ADR-070). */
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
    action: 'reopen',
  });
}
