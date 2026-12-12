import { getTranslations } from 'next-intl/server';

import { allergenName } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';

import { formatPreviewDate, type PreviewDish } from '@/lib/preview';

const GROUP_LABEL = {
  contains: 'contains',
  may_contain: 'mayContain',
  free: 'notPresent',
  unknown: 'notConfirmed',
} as const;

/**
 * A dish's allergens exactly as ALLERGEN_SAFETY §4 lists them: the confirmation stamp, then the
 * four groups, then the restaurant's notes; or the single "not confirmed" line. Shared by the
 * preview and the menu's dish page, so both show the same words.
 */
export async function DishAllergens({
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
  const t = await getTranslations('allergens');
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
