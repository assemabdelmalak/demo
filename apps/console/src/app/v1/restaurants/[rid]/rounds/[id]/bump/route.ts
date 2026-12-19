import { relayDeviceCall } from '@/lib/device-relay.server';

/** A kitchen tablet's "Bump order", through the console (P4-T10). */
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ rid: string; id: string }> },
) {
  const { rid, id } = await params;
  return relayDeviceCall(request, { kind: 'bump', restaurantId: rid, roundId: id });
}
