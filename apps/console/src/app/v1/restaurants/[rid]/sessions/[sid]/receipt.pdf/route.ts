import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet opening a table’s bill to print, through the console’s own address (P5-T04.b). */
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ rid: string; sid: string }> },
) {
  const { rid, sid } = await params;
  return relayDeviceCall(request, {
    kind: 'session',
    restaurantId: rid,
    sessionId: sid,
    action: 'receipt.pdf',
  });
}
