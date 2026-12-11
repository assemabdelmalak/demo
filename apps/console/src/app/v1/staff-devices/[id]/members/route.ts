import { relayDeviceCall } from '@/lib/device-relay.server';

/** Who may switch onto this tablet, asked with the device cookie the console's host keeps (ADR-044). */
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return relayDeviceCall(request, { kind: 'members', deviceId: id });
}
