import { type ReactNode } from 'react';

import { type UiLocale } from '@radd/shared/i18n';
import { cn } from '@radd/ui';

import { LanguageSwitch } from '@/components/language-switch';
import { MenuPicture } from '@/components/menu-picture';
import { TextSizeControl } from '@/components/text-size-control';
import { type MenuImage } from '@/lib/images';

/** The cover is as wide as the page, up to the page's 28 rem (448 px). */
const COVER_SIZES = '(min-width: 448px) 448px, 100vw';

/**
 * The top of the menu (UX §6.1): the cover (16:9, at most 180 px tall, its thumbhash while it
 * loads) with the logo over its bottom-start edge, then the name and the status line. The text
 * size control (A / A+ / A++, ADR-058) and the language switch sit top-end, over the cover when
 * there is one; at a table, **Call staff** (P4-T11) comes first in that row. Both pictures are decoration: the name is right there as text.
 */
export function MenuHeader({
  name,
  status,
  cover,
  logo,
  languages,
  action,
}: {
  name: string;
  status: string;
  cover: MenuImage | null;
  logo: MenuImage | null;
  languages: readonly UiLocale[];
  /** At a table, **Call staff** (P4-T11), first in the top-end row; given its surface on a cover. */
  action?: (onCover: boolean) => ReactNode;
}) {
  return (
    <header className="relative">
      {cover ? (
        <div className="aspect-video max-h-[180px] w-full overflow-hidden bg-line">
          <MenuPicture
            image={cover}
            alt=""
            sizes={COVER_SIZES}
            priority
            className="size-full object-cover"
          />
        </div>
      ) : null}
      <div
        className={cn(
          'z-20 flex items-start gap-2',
          cover ? 'absolute end-3 top-3' : 'relative justify-end px-4 pt-3',
        )}
      >
        {action ? action(cover !== null) : null}
        <TextSizeControl className={cover ? 'bg-surface' : undefined} />
        {languages.length > 1 ? (
          <LanguageSwitch locales={languages} className={cover ? 'bg-surface' : undefined} />
        ) : null}
      </div>
      <div className="flex items-end gap-3 px-4 pb-4 pt-3">
        {logo ? (
          <div
            className={cn(
              'relative size-16 shrink-0 overflow-hidden rounded-xl border-2 border-surface bg-surface',
              cover && '-mt-11',
            )}
            data-testid="menu-logo"
          >
            <MenuPicture image={logo} alt="" sizes="64px" className="size-full object-contain" />
          </div>
        ) : null}
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-display font-semibold">{name}</h1>
          {status ? (
            <p className="text-small text-muted" data-testid="menu-status">
              {status}
            </p>
          ) : null}
        </div>
      </div>
    </header>
  );
}
