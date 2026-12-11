import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { type ReactNode } from 'react';

import { MobileNav } from './mobile-nav';
import { NavLinks } from './nav-links';
import { type RestaurantScope, RestaurantSwitcher } from './restaurant-switcher';
import { UserMenu } from './user-menu';

import { LanguageSwitch } from '@/components/language-switch';
import { ThemeToggle } from '@/components/theme-toggle';
import { UnsavedChangesProvider } from '@/components/unsaved/unsaved-changes';
import { adminLinkFor, NAV_ITEMS, type NavItem, ownerNavItems, type Shell } from '@/lib/navigation';
import { type ShellContext } from '@/lib/session.server';
import { SWITCH_PATH } from '@/lib/team';
import { parseConsoleTheme, THEME_COOKIE } from '@/lib/theme';

type ShellProps =
  | { shell: 'owner'; restaurant: RestaurantScope }
  | { shell: Exclude<Shell, 'owner'>; restaurant?: undefined };

/**
 * The signed-in frame shared by every role (ADR-030): a header with the organisation (and, in
 * the owner shell, the restaurant), the language switch, the theme toggle and the account menu,
 * and the shell's navigation, which is a column on the start side from `md` and a sheet behind
 * the menu button below it. The owner shell's navigation leads into one restaurant (ADR-036).
 */
export async function AppShell({
  context,
  children,
  ...props
}: ShellProps & { context: ShellContext; children: ReactNode }) {
  const t = await getTranslations();
  const theme = parseConsoleTheme((await cookies()).get(THEME_COOKIE)?.value);
  const { me, membership } = context;
  const items: readonly NavItem[] =
    props.shell === 'owner' ? ownerNavItems(props.restaurant.current.id) : NAV_ITEMS[props.shell];
  const links = items.map((item) => ({ href: item.href, label: t(`nav.${item.key}`) }));
  const adminHref = adminLinkFor(me, props.shell);
  if (adminHref) links.push({ href: adminHref, label: t('shell.admin') });
  const organization = membership?.name ?? t('brand');
  const heading = props.shell === 'admin' ? t('shell.admin') : organization;
  const switcher = props.restaurant
    ? {
        scope: props.restaurant,
        label: t('shell.restaurant'),
        menuLabel: t('shell.switchRestaurant'),
      }
    : undefined;

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-button focus:bg-surface focus:px-4 focus:py-3"
      >
        {t('shell.skipToContent')}
      </a>
      <header className="flex items-center gap-2 border-b border-border px-2 py-2 sm:px-4">
        <MobileNav
          links={links}
          navLabel={t('shell.navLabel')}
          openLabel={t('shell.openMenu')}
          title={heading}
          switcher={switcher}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          {props.restaurant ? (
            <>
              <p className="truncate text-body font-semibold">
                <bdi>{props.restaurant.current.name}</bdi>
              </p>
              <p className="truncate text-caption text-muted">
                <bdi>{organization}</bdi>
                {membership ? ` · ${t(`roleBadge.${membership.role}`)}` : null}
              </p>
            </>
          ) : (
            <>
              <p className="truncate text-body font-semibold">{heading}</p>
              {membership && props.shell !== 'admin' ? (
                <p className="truncate text-caption text-muted">
                  {t(`roleBadge.${membership.role}`)}
                </p>
              ) : null}
            </>
          )}
        </div>
        <LanguageSwitch />
        <ThemeToggle initial={theme} compact />
        <UserMenu
          name={me.user.name}
          email={me.user.email}
          switchHref={me.session.staffDeviceId ? SWITCH_PATH : undefined}
        />
      </header>
      <div className="flex flex-1">
        <aside className="hidden w-60 shrink-0 flex-col gap-3 border-e border-border p-3 md:flex">
          {switcher ? <RestaurantSwitcher {...switcher} /> : null}
          <NavLinks links={links} label={t('shell.navLabel')} />
        </aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 md:px-8">
          <UnsavedChangesProvider>{children}</UnsavedChangesProvider>
        </main>
      </div>
    </div>
  );
}
