import { type Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';

import { openStatusAt } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { Alert } from '@radd/ui';

import { MenuView } from '@/components/menu-view';
import { scheduledAvailability } from '@/lib/menu-availability';
import { getPreview } from '@/lib/menu-data.server';
import { formatPreviewDate } from '@/lib/preview';

/** A draft kept for an hour; it is read fresh on every visit and never cached (ADR-041). */
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('preview');
  // The token is the only credential: no search engine keeps the page, no link passes it on.
  return {
    title: t('title'),
    robots: { index: false, follow: false, nocache: true },
    referrer: 'no-referrer',
  };
}

/** What diners would see if the owner published now, in the draft's own layout (ADR-050). */
export default async function PreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  /** `c`: the category shown when the draft is one category at a time; `q` and the filters. */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const { c, q, ...filterParams } = await searchParams;
  const locale = (await getLocale()) as UiLocale;
  const t = await getTranslations('preview');
  const preview = await getPreview(token);

  if (!preview) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
        <h1 className="text-title font-semibold">{t('ended.title')}</h1>
        <p className="text-body text-muted">{t('ended.body')}</p>
      </main>
    );
  }

  const { snapshot } = preview;
  const { openingHours, timezone } = snapshot.restaurant;
  const now = new Date();
  return (
    <MenuView
      snapshot={snapshot}
      locale={locale}
      openStatus={openStatusAt(openingHours, timezone, now)}
      // The rate the owner had set when the link was made (ADR-051).
      lbpRate={preview.lbpRate}
      availability={scheduledAvailability(snapshot, now)}
      path={`/preview/${token}`}
      category={c}
      query={q}
      filterParams={filterParams}
      preview={{
        banner: (
          <Alert title={t('banner')} data-testid="preview-banner">
            {t('bannerBody', {
              time: formatPreviewDate(preview.expiresAt, locale, timezone, 'time'),
            })}
          </Alert>
        ),
      }}
    />
  );
}
