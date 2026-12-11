import { useTranslations } from 'next-intl';

import { richTags } from '@/components/rich-text';
import { menuLink } from '@/lib/menu-link';

/**
 * "Your menu will be at m.<domain>/r/beit-tayta" under the menu link field, updated as the owner
 * types (ADR-047). The field points to it with `aria-describedby`, so a screen reader reads the
 * whole link too.
 */
export function MenuLinkPreview({ id, base, slug }: { id: string; base: string; slug: string }) {
  const t = useTranslations('menuLink');
  return (
    <p id={id} className="text-caption text-muted wrap-anywhere">
      {t.rich('preview', { ...richTags, link: menuLink(base, slug) })}
    </p>
  );
}
