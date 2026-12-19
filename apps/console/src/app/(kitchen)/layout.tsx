import { type ReactNode } from 'react';

import { AppShell } from '@/components/shell/app-shell';
import { requireShell } from '@/lib/session.server';

/** Kitchen members: the kitchen display (P4-T10). */
export default async function KitchenLayout({ children }: { children: ReactNode }) {
  const context = await requireShell('kitchen');
  return (
    <AppShell shell="kitchen" context={context}>
      {children}
    </AppShell>
  );
}
