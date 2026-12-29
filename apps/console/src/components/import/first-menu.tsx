import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { Alert, Button } from '@radd/ui';

import { restaurantPath } from '@/lib/navigation';

/** After "Create your restaurant" (P6-T03.c): the two ways to a menu, until it has a category. */
export async function FirstMenu({ restaurantId }: { restaurantId: string }) {
  const t = await getTranslations('imports');
  const menu = restaurantPath(restaurantId);
  return (
    <Alert tone="info" title={t('start.title')} data-testid="first-menu">
      <p>{t('start.body')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link href={`${menu}/import`}>{t('link')}</Link>
        </Button>
        <Button asChild size="sm" variant="secondary">
          <Link href={menu}>{t('byHand')}</Link>
        </Button>
      </div>
    </Alert>
  );
}
