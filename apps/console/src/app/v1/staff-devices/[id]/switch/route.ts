import { relayDeviceCall } from '@/lib/device-relay.server';

/** The PIN switch, through the console's own address so it sees the device cookie (ADR-026). */
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return relayDeviceCall(request, { kind: 'switch', deviceId: id });
}
