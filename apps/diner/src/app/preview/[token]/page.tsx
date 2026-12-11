import { type Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';

import { allergenName, type MenuPreview, menuPreviewSchema } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { Alert, Price, ThemeProvider } from '@radd/ui';

import { LanguageSwitch } from '@/components/language-switch';
import { serverApiClient } from '@/lib/api.server';
import { formatPreviewDate, isPreviewToken, type PreviewDish, previewMenu } from '@/lib/preview';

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

/** The preview, or null when the link has ended, was cancelled or was never one. */
async function loadPreview(token: string): Promise<MenuPreview | null> {
  if (!isPreviewToken(token)) return null;
  const api = await serverApiClient();
  const { data, response } = await api.GET('/v1/public/menu-previews/{token}', {
    params: { path: { token } },
    cache: 'no-store',
  });
  if (response.status === 404 || response.status === 400) return null;
  if (!data) throw new Error(`The menu preview could not be read (${response.status})`);
  return menuPreviewSchema.parse(data);
}

const GROUP_LABEL = {
  contains: 'contains',
  may_contain: 'mayContain',
  free: 'notPresent',
  unknown: 'notConfirmed',
} as const;

async function DishAllergens({
  dish,
  locale,
  restaurantName,
  timeZone,
}: {
  dish: PreviewDish;
  locale: UiLocale;
  restaurantName: string;
  timeZone: string;
}) {
  const t = await getTranslations('preview.allergens');
  const { allergens } = dish;
  return (
    <div className="flex flex-col gap-1 text-small" data-testid="dish-allergens">
      <p className="font-semibold">{t('title')}</p>
      {allergens.kind === 'never' ? (
        <p>{t('never')}</p>
      ) : (
        <>
          <p className="text-muted">
            {t('stamp', {
              restaurant: restaurantName,
              date: formatPreviewDate(allergens.confirmedAt, locale, timeZone, 'date'),
            })}
          </p>
          <dl className="flex flex-col gap-1">
            {allergens.groups.map((group) => (
              <div key={group.status}>
                <dt className="inline font-semibold">{t(GROUP_LABEL[group.status])}: </dt>
                <dd className="inline">
                  {group.allergens.map((code) => allergenName(code, locale)).join(t('separator'))}
                </dd>
              </div>
            ))}
          </dl>
          {allergens.notes.map((note) => (
            <p key={note.allergen} className="border-s-2 border-line ps-2">
              {t('note', {
                restaurant: restaurantName,
                allergen: allergenName(note.allergen, locale),
                note: note.text,
              })}
            </p>
          ))}
        </>
      )}
    </div>
  );
}

/** What diners would see if the owner published now. P3-T02 gives it the real menu layout. */
export default async function PreviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = (await getLocale()) as UiLocale;
  const t = await getTranslations('preview');
  const preview = await loadPreview(token);

  if (!preview) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
        <h1 className="text-title font-semibold">{t('ended.title')}</h1>
        <p className="text-body text-muted">{t('ended.body')}</p>
      </main>
    );
  }

  const menu = previewMenu(preview.snapshot, locale);
  return (
    <ThemeProvider className="min-h-dvh bg-surface text-ink">
      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="text-small text-muted">{t('eyebrow')}</span>
        <LanguageSwitch />
      </header>
      <main className="mx-auto flex max-w-md flex-col gap-6 px-4 pb-10 pt-2">
        <Alert title={t('banner')} data-testid="preview-banner">
          {t('bannerBody', {
            time: formatPreviewDate(preview.expiresAt, locale, menu.timezone, 'time'),
          })}
        </Alert>
        <h1 className="text-display font-semibold">{menu.restaurantName}</h1>
        <p className="text-small text-muted">{t('allergens.footer')}</p>
        {menu.sections.length === 0 ? <p className="text-body">{t('empty')}</p> : null}
        {menu.sections.map((section) => (
          <section
            key={section.id}
            aria-labelledby={`category-${section.id}`}
            className="flex flex-col gap-4"
          >
            <div>
              <h2 id={`category-${section.id}`} className="text-title font-semibold">
                {section.name}
              </h2>
              {section.description ? (
                <p className="text-small text-muted">{section.description}</p>
              ) : null}
            </div>
            <ul className="flex flex-col divide-y divide-line border-y border-line">
              {section.dishes.map((dish) => (
                <li key={dish.id} className="flex flex-col gap-2 py-4" data-testid="preview-dish">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-dish font-semibold">{dish.name}</h3>
                      {dish.description ? (
                        <p className="text-small text-muted">{dish.description}</p>
                      ) : null}
                    </div>
                    {dish.prices.length === 1 && dish.prices[0]?.label === null ? (
                      <Price primary={dish.prices[0].amount} />
                    ) : null}
                  </div>
                  {dish.prices.length > 1 || dish.prices[0]?.label ? (
                    <ul className="flex flex-col gap-1 text-small">
                      {dish.prices.map((price) => (
                        <li key={price.label} className="flex justify-between gap-3">
                          <span>{price.label}</span>
                          <Price primary={price.amount} />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <DishAllergens
                    dish={dish}
                    locale={locale}
                    restaurantName={menu.restaurantName}
                    timeZone={menu.timezone}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
    </ThemeProvider>
  );
}
