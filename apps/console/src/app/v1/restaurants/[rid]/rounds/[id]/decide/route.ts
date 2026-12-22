import { relayDeviceCall } from '@/lib/device-relay.server';

/** A tablet's decision on a round, through the console's own address (P4-T09.a, ADR-026). */
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ rid: string; id: string }> },
) {
  const { rid, id } = await params;
  return relayDeviceCall(request, { kind: 'decide', restaurantId: rid, roundId: id });
}
