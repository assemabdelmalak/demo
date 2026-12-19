import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet reading a table's detail, through the console's own address (P4-T09.b). */
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ rid: string; sid: string }> },
) {
  const { rid, sid } = await params;
  return relayDeviceCall(request, { kind: 'session', restaurantId: rid, sessionId: sid });
}
