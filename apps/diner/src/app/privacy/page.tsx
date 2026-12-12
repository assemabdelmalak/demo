import { type Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { NoticePage } from '@/components/notice-page';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('privacy');
  return { title: t('title') };
}

/**
 * What the menu keeps about a diner, in plain words (plan default 6): a short draft for the owner
 * to read. The legal texts come in P9-T06.
 */
export default async function PrivacyPage() {
  const t = await getTranslations('privacy');
  return (
    <NoticePage
      title={t('title')}
      paragraphs={[t('body1'), t('body2'), t('body3'), t('body4')]}
      testId="privacy"
    />
  );
}
