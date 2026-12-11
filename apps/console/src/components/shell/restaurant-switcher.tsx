'use client';

import { Check, ChevronsUpDown } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@radd/ui';

import { switchRestaurantHref } from '@/lib/navigation';

export interface RestaurantSummary {
  id: string;
  name: string;
}

export interface RestaurantScope {
  current: RestaurantSummary;
  restaurants: readonly RestaurantSummary[];
}

/**
 * Moves between the organisation's restaurants, staying on the same section (ADR-036). Shown only
 * when there is more than one: the header already names the only one. Each choice is a link, so it
 * can also be opened in a new tab.
 */
export function RestaurantSwitcher({
  scope,
  label,
  menuLabel,
  onNavigate,
}: {
  scope: RestaurantScope;
  label: string;
  menuLabel: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  if (scope.restaurants.length < 2) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" className="h-auto w-full justify-between px-3 py-1 text-start">
          <span className="flex min-w-0 flex-col">
            <span className="text-caption font-normal text-muted">{label}</span>
            <bdi className="truncate">{scope.current.name}</bdi>
          </span>
          <ChevronsUpDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[60dvh] overflow-y-auto">
        <DropdownMenuLabel>{menuLabel}</DropdownMenuLabel>
        {scope.restaurants.map((restaurant) => {
          const current = restaurant.id === scope.current.id;
          return (
            <DropdownMenuItem key={restaurant.id} asChild>
              <Link
                href={switchRestaurantHref(pathname, restaurant.id)}
                aria-current={current ? 'page' : undefined}
                onClick={onNavigate}
              >
                <Check aria-hidden="true" className={cn('size-4', current ? '' : 'invisible')} />
                <bdi className="min-w-0 truncate">{restaurant.name}</bdi>
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
