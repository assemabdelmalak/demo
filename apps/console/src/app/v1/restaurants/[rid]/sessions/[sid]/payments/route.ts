import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet recording a payment, through the console’s own address (P5-T03.b). */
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
    action: 'payments',
  });
}
