'use client';

import { useTranslations } from 'next-intl';

/** Says that AI wrote these words and nobody checked them yet, on an import's draft and on the menu. */
export function MachineMark() {
  const t = useTranslations('translation');
  return <span className="text-caption font-normal text-muted italic">{t('machine')}</span>;
}
