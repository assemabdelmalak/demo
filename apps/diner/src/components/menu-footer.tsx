import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { RateDisclosure } from '@/components/rate-disclosure';
import { type RateDisclosure as Disclosure } from '@/lib/preview';

/**
 * The end of the menu (UX §6.2, ALLERGEN_SAFETY §6): the allergen notice, the rate behind the
 * second price line (ADR-051), links to the allergen notice and the privacy page, and the one
 * small "Powered by Radd" line (UX §1).
 */
export async function MenuFooter({ disclosure }: { disclosure: Disclosure | null }) {
  const t = await getTranslations('menu.footer');
  const tAllergens = await getTranslations('allergens');
  const link =
    'inline-flex min-h-11 items-center text-small font-semibold underline underline-offset-4';
  return (
    <footer
      className="flex flex-col gap-3 border-t border-line px-4 pb-10 pt-6"
      data-testid="menu-footer"
    >
      <p className="text-small text-muted">{tAllergens('footer')}</p>
      <RateDisclosure disclosure={disclosure} />
      <nav aria-label={t('links')} className="flex flex-wrap gap-x-6">
        <Link href="/allergen-notice" prefetch={false} className={link}>
          {t('allergenNotice')}
        </Link>
        <Link href="/privacy" prefetch={false} className={link}>
          {t('privacy')}
        </Link>
      </nav>
      <p className="text-caption text-muted">{t('poweredBy')}</p>
    </footer>
  );
}
