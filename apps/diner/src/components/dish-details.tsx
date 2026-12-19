import { getTranslations } from 'next-intl/server';
import { type ReactNode } from 'react';

import { loadPublicEnv } from '@radd/config/env';
import { defaultSelection, type OptionGroupRule } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { Price } from '@radd/ui';

import { DishAllergens } from '@/components/dish-allergens';
import { DishChoices } from '@/components/dish-choices';
import { DishCtaButton } from '@/components/dish-cta-button';
import { DishViewEvent } from '@/components/menu-analytics';
import { MenuPicture } from '@/components/menu-picture';
import { RateDisclosure } from '@/components/rate-disclosure';
import { type DishPageData } from '@/lib/dish-data.server';
import { menuImage } from '@/lib/images';

/** The photo fills the column: at most 28 rem (the menu's width), else the screen. */
const PHOTO_SIZES = '(min-width: 28rem) 28rem, 100vw';

/**
 * Everything about one dish (UX §6.3, ADR-052), the same on its own page and in the sheet over
 * the menu: the photo at 4:3, the name in the reader's language with the other one under it, the
 * description, the key ingredients ("can remove"), the sizes and options with the price as the
 * diner chooses, each option's allergen impact, the allergen section (ALLERGEN_SAFETY §4) and the
 * rate line. `title` is the name as a
 * heading: the page's `h1`, or the sheet's announced title.
 *
 * The bottom button (`DishCtaButton`) is worked out on the phone, which knows whether the diner
 * sits at a table; joined there, the sheet adds the dish to their order (P4-T05.b, ADR-052).
 */
export async function DishDetails({
  data,
  locale,
  title,
  editItemId = null,
}: {
  data: DishPageData;
  locale: UiLocale;
  title: ReactNode;
  /** One's own draft to change (`?item=` on the sheet's address, P4-T05.b). */
  editItemId?: string | null;
}) {
  const t = await getTranslations('menu');
  const { detail, state, orderingMode, disclosure, restaurantName, timeZone } = data;
  const { dish } = detail;
  const publicEnv = loadPublicEnv('diner');
  const image = menuImage(dish.image, publicEnv.NEXT_PUBLIC_CDN_URL);
  const single = dish.prices.length === 1 && dish.prices[0]?.label === null ? dish.prices[0] : null;
  const unavailableOptionIds = new Set(
    detail.groups.flatMap((group) =>
      group.options.filter((option) => option.soldOut).map((option) => option.id),
    ),
  );
  const ruleText = (rule: OptionGroupRule): string => {
    switch (rule.kind) {
      case 'optional':
        return t('options.optional');
      case 'upTo':
        return t('options.upTo', { max: String(rule.max) });
      case 'exactly':
        return t('options.exactly', { count: String(rule.count) });
      case 'between':
        return t('options.between', { min: String(rule.min), max: String(rule.max) });
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="dish-details" data-state={state}>
      {/* The dish opened, on its sheet or its page (P3-T07.b, ADR-056). */}
      <DishViewEvent
        restaurantId={data.restaurantId}
        dishId={dish.id}
        apiUrl={publicEnv.NEXT_PUBLIC_API_URL}
        locale={locale}
      />
      {image ? (
        <div className="aspect-[4/3] w-full overflow-hidden rounded-image bg-line">
          <MenuPicture
            image={image}
            alt=""
            sizes={PHOTO_SIZES}
            loading="eager"
            className="size-full object-cover"
          />
        </div>
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          {title}
          {detail.otherName ? (
            <p className="text-small text-muted" data-testid="dish-other-name">
              {detail.otherName}
            </p>
          ) : null}
        </div>
        {single ? <Price primary={single.primary} secondary={single.secondary} /> : null}
      </div>
      {state === 'available' ? null : (
        <span
          className="inline-flex w-fit items-center rounded-chip border border-line px-2 py-0.5 text-caption font-semibold text-ink"
          data-testid="dish-unavailable"
        >
          {t(state === 'soldOut' ? 'dish.soldOut' : 'dish.notNow')}
        </span>
      )}
      {dish.description ? <p className="text-body text-muted">{dish.description}</p> : null}
      {detail.ingredients.length > 0 ? (
        <section aria-labelledby="dish-ingredients" className="flex flex-col gap-2">
          <p id="dish-ingredients" className="text-body font-semibold">
            {t('dish.ingredients')}
          </p>
          <ul className="flex flex-wrap gap-2" data-testid="dish-ingredients">
            {detail.ingredients.map((ingredient) => (
              <li
                key={ingredient.id}
                className="inline-flex items-center gap-1.5 rounded-chip border border-line px-3 py-1 text-small"
              >
                {ingredient.name}
                {ingredient.removable ? (
                  <span className="text-caption text-muted" data-testid="can-remove">
                    {t('dish.canRemove')}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <DishChoices
        dishId={dish.id}
        selectable={detail.selectable}
        sizes={detail.sizes}
        groups={detail.groups}
        initial={defaultSelection(detail.selectable, unavailableOptionIds)}
        currency={detail.currency}
        lbpRate={data.lbpRate}
        locale={locale}
        text={{
          sizes: t('dish.sizes'),
          none: t('options.none'),
          required: t('options.required'),
          soldOut: t('dish.soldOut'),
          price: t('options.price'),
          adds: Object.fromEntries(
            detail.groups.flatMap((group) =>
              group.options.flatMap((option) =>
                option.allergens.kind === 'adds'
                  ? [
                      [
                        option.id,
                        t('options.adds', {
                          allergens: option.allergens.allergens
                            .map(({ name }) => name)
                            .join(t('options.separator')),
                        }),
                      ],
                    ]
                  : [],
              ),
            ),
          ),
          impactNotConfirmed: t('options.impactNotConfirmed'),
          rules: Object.fromEntries(detail.groups.map((group) => [group.id, ruleText(group.rule)])),
        }}
        {...(data.order
          ? {
              order: {
                data: data.order,
                orderingMode,
                dishState: state,
                dishName: dish.name,
                restaurantId: data.restaurantId,
                apiUrl: publicEnv.NEXT_PUBLIC_API_URL,
                editItemId,
              },
            }
          : {})}
        action={
          <DishCtaButton
            orderingMode={orderingMode}
            dishState={state}
            joinLabel={t('dish.joinToOrder')}
            inBar={detail.sizes.length > 0 || detail.groups.length > 0}
          />
        }
      >
        <DishAllergens
          dish={dish}
          locale={locale}
          restaurantName={restaurantName}
          timeZone={timeZone}
        />
        <RateDisclosure disclosure={disclosure} />
      </DishChoices>
    </div>
  );
}
