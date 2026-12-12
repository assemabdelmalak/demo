import { getTranslations } from 'next-intl/server';
import { type ReactNode } from 'react';

import { DishRowView } from '@/components/dish-row-view';
import { dishLinkId } from '@/lib/dish-link';
import { type MenuImage } from '@/lib/images';
import { type DishState } from '@/lib/menu-availability';
import { type PreviewDish } from '@/lib/preview';

/** One dish in the menu, rendered on the server in the reader's language (see `DishRowView`). */
export async function DishRow({
  dish,
  image,
  state,
  href,
  eager,
  first = false,
  children,
}: {
  dish: PreviewDish;
  image: MenuImage | null;
  state: DishState;
  /** The dish's own page, or null where the name is not a link (the owner's preview). */
  href: string | null;
  /** The first six photos of the page load at once; the rest when they come near. */
  eager: boolean;
  /** One of the first screen's largest pictures: asked for first (P3-T08). */
  first?: boolean;
  /** Shown under the row: the preview's allergen lists. */
  children?: ReactNode;
}) {
  const t = await getTranslations('menu.dish');
  return (
    <DishRowView
      dish={dish}
      name={dish.name}
      description={dish.description}
      labels={{
        vegan: dish.tags.vegan ? t('vegan') : null,
        spice: dish.tags.spice > 0 ? t('spice', { level: dish.tags.spice }) : null,
        chefPick: dish.tags.chefPick ? t('chefPick') : null,
        unavailable: state === 'available' ? null : t(state === 'soldOut' ? 'soldOut' : 'notNow'),
      }}
      image={image}
      state={state}
      href={href}
      linkId={dishLinkId(dish.id)}
      eager={eager}
      first={first}
    >
      {children}
    </DishRowView>
  );
}
