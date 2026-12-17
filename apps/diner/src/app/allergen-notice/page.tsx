import { type Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { NoticePage } from '@/components/notice-page';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('allergenNotice');
  return { title: t('title') };
}

/**
 * Where the menu's allergen information comes from and how to read it (ALLERGEN_SAFETY §1, §4,
 * linked from the footer as §6 asks). The same for every restaurant: the statuses themselves come
 * only from each restaurant's confirmed data.
 */
export default async function AllergenNoticePage() {
  const t = await getTranslations('allergenNotice');
  return (
    <NoticePage
      title={t('title')}
      paragraphs={[t('body1'), t('body2'), t('body3')]}
      testId="allergen-notice"
    />
  );
}
