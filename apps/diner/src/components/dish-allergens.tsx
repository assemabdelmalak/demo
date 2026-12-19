import { getTranslations } from 'next-intl/server';

import { allergenName } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { AllergenIcon, AllergenStatusIcon } from '@radd/ui';

import { AllergyCallButton } from '@/components/allergy-call-button';
import { formatPreviewDate, type PreviewDish } from '@/lib/preview';

const GROUP_LABEL = {
  contains: 'contains',
  may_contain: 'mayContain',
  free: 'notPresent',
  unknown: 'notConfirmed',
} as const;

/**
 * A dish's allergen section exactly as ALLERGEN_SAFETY §4 lists it (ADR-052, P3-T04.b): the title,
 * then the confirmation stamp and the four groups in their order (Contains, May contain, Not
 * present (confirmed), Not confirmed), each status with its own shape and each allergen with its
 * icon and name, so nothing rests on colour; then the restaurant's own notes, set apart and
 * attributed to it. A dish never confirmed gets the single "not confirmed" line instead. The
 * kitchen footer closes the section either way, with **Call staff** under it at a table (P4-T11,
 * ADR-065), which asks staff for allergy help.
 *
 * Built only from the published snapshot (`previewMenu`'s grouping), never from AI text. Shared
 * by the dish sheet, the dish page and the owner's preview, so all three say the same words.
 * Under the footer, a line that CSS shows only when the menu is a saved copy or the phone is
 * offline (P3-T06): the saved menu may be out of date.
 * `titled={false}` leaves the title out where something else already names the section (the
 * preview's disclosure).
 */
export async function DishAllergens({
  dish,
  locale,
  restaurantName,
  timeZone,
  titled = true,
}: {
  dish: PreviewDish;
  locale: UiLocale;
  restaurantName: string;
  timeZone: string;
  titled?: boolean;
}) {
  const t = await getTranslations('allergens');
  const { allergens } = dish;
  const titleId = `allergens-${dish.id}`;
  return (
    <section
      aria-labelledby={titled ? titleId : undefined}
      aria-label={titled ? undefined : t('title')}
      className="flex flex-col gap-3 rounded-allergen border border-line p-3 text-small"
      data-testid="dish-allergens"
      data-kind={allergens.kind}
    >
      {titled ? (
        <p id={titleId} className="text-body font-semibold">
          {t('title')}
        </p>
      ) : null}
      {allergens.kind === 'never' ? (
        <p className="flex items-start gap-2 font-semibold" data-testid="allergens-never">
          <AllergenStatusIcon status="unknown" className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>{t('never')}</span>
        </p>
      ) : (
        <>
          <p className="text-muted" data-testid="allergens-stamp">
            {t('stamp', {
              restaurant: restaurantName,
              date: formatPreviewDate(allergens.confirmedAt, locale, timeZone, 'date'),
            })}
          </p>
          <dl className="flex flex-col gap-3">
            {allergens.groups.map((group) => (
              <div
                key={group.status}
                className="flex flex-col gap-1.5"
                data-testid="allergen-group"
                data-status={group.status}
              >
                <dt className="flex items-center gap-2 font-semibold">
                  <AllergenStatusIcon
                    status={group.status}
                    className="size-5 shrink-0"
                    aria-hidden
                  />
                  {t(GROUP_LABEL[group.status])}
                </dt>
                <dd>
                  <ul className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {group.allergens.map((code) => (
                      <li key={code} className="inline-flex items-center gap-1.5">
                        <AllergenIcon allergen={code} className="size-5 shrink-0" aria-hidden />
                        {allergenName(code, locale)}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ))}
          </dl>
          {allergens.notes.map((note) => (
            <p
              key={note.allergen}
              className="border-s-2 border-line ps-2"
              data-testid="allergen-note"
            >
              {t('note', {
                restaurant: restaurantName,
                allergen: allergenName(note.allergen, locale),
                note: note.text,
              })}
            </p>
          ))}
        </>
      )}
      <p className="border-t border-line pt-3 text-muted" data-testid="allergens-footer">
        {t('footer')}
      </p>
      <AllergyCallButton />
      {/* Shown by CSS only on a saved copy or offline (P3-T06): the phone may hold an old menu. */}
      <p className="font-semibold" data-saved-note data-testid="allergens-saved-note">
        {t('savedNote')}
      </p>
    </section>
  );
}
