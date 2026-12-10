import { PinSwitch } from '@/components/team/pin-switch';
import { pageMetadata } from '@/lib/metadata';
import { loadMeIfReachable } from '@/lib/session.server';

export const generateMetadata = () => pageMetadata('switch.title');

/**
 * The shared tablet's PIN switch (P2-T11.b, ADR-044). Open to anyone: the tablet's own cookie
 * and a member's PIN are what count. When someone is already switched in on this tablet, its
 * ID comes from their session too, in case this browser has forgotten it.
 */
export default async function SwitchPage() {
  const me = await loadMeIfReachable();
  const signedInDeviceId = me?.session.pinSession ? me.session.staffDeviceId : null;
  return <PinSwitch signedInDeviceId={signedInDeviceId} />;
}
