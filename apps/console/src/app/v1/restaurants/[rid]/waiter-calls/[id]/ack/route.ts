import { relayDeviceCall } from '@/lib/device-relay.server';

/** A floor tablet's "On my way" for a waiter call, through the console (P4-T11). */
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ rid: string; id: string }> },
) {
  const { rid, id } = await params;
  return relayDeviceCall(request, {
    kind: 'call',
    restaurantId: rid,
    callId: id,
    action: 'ack',
  });
}
