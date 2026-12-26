import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet opening a table again after its bill was asked for (P5-T03.b). */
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
    action: 'reopen',
  });
}
