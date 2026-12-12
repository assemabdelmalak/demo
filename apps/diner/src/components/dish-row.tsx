import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { type ReactNode } from 'react';

import { ChefPickIcon, cn, Price, SpiceIcon, VeganIcon } from '@radd/ui';

import { MenuPicture } from '@/components/menu-picture';
import { dishLinkId } from '@/lib/dish-link';
import { type MenuImage } from '@/lib/images';
import { type DishState } from '@/lib/menu-availability';
import { type DishTags, type PreviewDish } from '@/lib/preview';

/**
 * One dish in the menu (UX §6.2, ADR-050): the name, two lines of description and the tag icons;
 * the price block and the 84 × 84 photo at the end edge. A dish without a photo has no empty box.
 *
 * A dish that cannot be ordered now stays where it is with a chip ("Not available today", or "Not
 * available now" outside its own hours). Its photo and icons fade to 50 %; its words and price
 * turn `muted` instead of fading, so they stay readable (WCAG 1.4.3) and the name still opens the
 * dish.
 */
export async function DishRow({
  dish,
  image,
  state,
  href,
  eager,
  children,
}: {
  dish: PreviewDish;
  image: MenuImage | null;
  state: DishState;
  /** The dish's own page, or null where the name is not a link (the owner's preview). */
  href: string | null;
  /** The first six photos of the page load at once; the rest when they come near. */
  eager: boolean;
  /** Shown under the row: the preview's allergen lists. */
  children?: ReactNode;
}) {
  const t = await getTranslations('menu.dish');
  const unavailable = state !== 'available';
  const single = dish.prices.length === 1 && dish.prices[0]?.label === null ? dish.prices[0] : null;
  const fade = unavailable ? 'opacity-50' : undefined;
  const labels = {
    vegan: dish.tags.vegan ? t('vegan') : null,
    spice: dish.tags.spice > 0 ? t('spice', { level: dish.tags.spice }) : null,
    chefPick: dish.tags.chefPick ? t('chefPick') : null,
  };

  return (
    <li className="flex flex-col gap-2 py-3" data-testid="menu-dish" data-state={state}>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className={cn('text-dish font-semibold', unavailable && 'text-muted')}>
            {href ? (
              <Link
                id={dishLinkId(dish.id)}
                href={href}
                // The sheet opens over the menu where it is (P3-T04.a); it is fetched on the tap,
                // not ahead for every row (the API's rate limit is per device).
                scroll={false}
                prefetch={false}
                className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              >
                {dish.name}
              </Link>
            ) : (
              dish.name
            )}
          </h3>
          {dish.description ? (
            <p className="line-clamp-2 text-small text-muted">{dish.description}</p>
          ) : null}
          <TagIcons tags={dish.tags} className={fade} labels={labels} />
          {unavailable ? (
            <span
              className="inline-flex w-fit items-center rounded-chip border border-line px-2 py-0.5 text-caption font-semibold text-ink"
              data-testid="dish-unavailable"
            >
              {t(state === 'soldOut' ? 'soldOut' : 'notNow')}
            </span>
          ) : null}
        </div>
        {single ? (
          <Price
            primary={single.primary}
            secondary={single.secondary}
            className={unavailable ? '[&>bdi]:text-muted' : undefined}
          />
        ) : null}
        {image ? (
          <div className={cn('size-21 shrink-0 overflow-hidden rounded-image bg-line', fade)}>
            <MenuPicture
              image={image}
              alt=""
              sizes="84px"
              loading={eager ? 'eager' : 'lazy'}
              className="size-full object-cover"
            />
          </div>
        ) : null}
      </div>
      {single ? null : (
        <ul className={cn('flex flex-col gap-1 text-small', fade)}>
          {dish.prices.map((price) => (
            <li key={price.label} className="flex justify-between gap-3">
              <span>{price.label}</span>
              <Price primary={price.primary} secondary={price.secondary} />
            </li>
          ))}
        </ul>
      )}
      {children}
    </li>
  );
}

/** The icons, each with its meaning for screen readers; nothing at all for a dish with no tags. */
function TagIcons({
  tags,
  labels,
  className,
}: {
  tags: DishTags;
  labels: { vegan: string | null; spice: string | null; chefPick: string | null };
  className?: string | undefined;
}) {
  if (!labels.vegan && !labels.spice && !labels.chefPick) return null;
  return (
    <ul className={cn('flex items-center gap-2', className)} data-testid="dish-tags">
      {labels.vegan ? (
        <li className="flex items-center" data-tag="vegan">
          <VeganIcon />
          <span className="sr-only">{labels.vegan}</span>
        </li>
      ) : null}
      {labels.spice ? (
        <li className="flex items-center" data-tag="spice" data-level={tags.spice}>
          {Array.from({ length: tags.spice }, (_, index) => (
            <SpiceIcon key={index} className="-me-1 last:me-0" />
          ))}
          <span className="sr-only">{labels.spice}</span>
        </li>
      ) : null}
      {labels.chefPick ? (
        <li className="flex items-center" data-tag="chef-pick">
          <ChefPickIcon />
          <span className="sr-only">{labels.chefPick}</span>
        </li>
      ) : null}
    </ul>
  );
}
