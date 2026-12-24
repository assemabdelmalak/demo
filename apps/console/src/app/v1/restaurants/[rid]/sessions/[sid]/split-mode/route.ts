import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet setting how a bill is split, through the console’s own address (P5-T03.b). */
export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ rid: string; sid: string }> },
) {
  const { rid, sid } = await params;
  return relayDeviceCall(request, {
    kind: 'session',
    restaurantId: rid,
    sessionId: sid,
    action: 'split-mode',
  });
}
