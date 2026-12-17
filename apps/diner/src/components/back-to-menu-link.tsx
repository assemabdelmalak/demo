'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { Button } from '@radd/ui';

/**
 * From `/r/{slug}/d/{dishId}` back to `/r/{slug}`. A not-found page is given no route
 * parameters, so the address is read instead.
 */
export function BackToMenuLink({ label }: { label: string }) {
  const pathname = usePathname();
  const menu = /^\/r\/[^/]+/.exec(pathname)?.[0] ?? '/';
  return (
    <Button asChild className="self-start">
      <Link href={menu}>{label}</Link>
    </Button>
  );
}
