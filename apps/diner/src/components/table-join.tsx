'use client';

import { useTranslations } from 'next-intl';
import { type ComponentType, useEffect, useState } from 'react';

import { type OrderingMode, type PublicSessionSummary } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import { type CurrencyDisplay } from '@radd/shared/money';

import { type TableOrderingProps } from '@/components/table-ordering';
import { TablePill } from '@/components/table-pill';
import { seatStore } from '@/lib/seat';
import { afterLoadWhenIdle } from '@/lib/when-idle';

export interface TableJoinProps {
  qrToken: string;
  /** The table's label ("5", "T3"). */
  label: string;
  /** The table's mode: the live session's, else the restaurant's (ADR-059). */
  orderingMode: OrderingMode;
  /** The table's live session as anyone with its code sees it; null when nobody joined. */
  summary: PublicSessionSummary | null;
  apiUrl: string;
  /** What the phone's own order shows (P4-T05.b): prices, and what the kitchen switched off. */
  order: TableOrderInfo;
}

export interface TableOrderInfo {
  /** The restaurant, for what the phone reports (`send_round`, ADR-056). */
  restaurantId: string;
  /** The restaurant's address name, for a draft's "Change" link to its dish. */
  slug: string;
  currency: CurrencyDisplay;
  lbpRate: number | null;
  defaultLocale: Locale;
  /** Dishes that cannot be ordered now (switched off, run out or out of hours). */
  unavailableItemIds: string[];
  /** Options switched off now. */
  unavailableOptionIds: string[];
}

/**
 * The joining code, loaded only on a table's page and only when needed (ADR-061): at once when
 * the diner asks to join, or, for a phone that joined this table before, once the page has loaded
 * and the phone is idle. A diner who only reads the menu never downloads it.
 */
const loadOrdering = () => import('./table-ordering');

/**
 * The table's place on its menu (P4-T02.b, GROUP_ORDERING §4): the pill with the people at the
 * table, and joining. The page's first JavaScript holds only this and the pill; the join sheet,
 * the waiting screen, the host's prompts and the live session (`useTableSession` and its socket)
 * come with `import()` when the diner taps the pill (or a dish sheet's "Join table to order"),
 * and the join sheet opens as soon as they arrive. A browse-only restaurant shows no pill: nobody joins there (GO §2).
 */
/** Whether this phone kept a ticket for this table (`table-join.ts` keeps it; read cheaply here). */
function joinedBefore(qrToken: string): boolean {
  try {
    return window.localStorage.getItem(`radd.table.${qrToken}`) !== null;
  } catch {
    return false;
  }
}

export function TableJoin(props: TableJoinProps) {
  const t = useTranslations('table');
  const { orderingMode, summary, label, qrToken } = props;
  const [Ordering, setOrdering] = useState<ComponentType<TableOrderingProps> | null>(null);
  const [openFirst, setOpenFirst] = useState(false);

  // The dish sheet reads where the diner sits; leaving the table's page leaves the table.
  useEffect(() => {
    seatStore.sit(orderingMode, false);
    return () => {
      seatStore.clear();
    };
  }, [orderingMode]);

  const [wanted, setWanted] = useState(false);

  useEffect(() => {
    if (orderingMode === 'browse_only') return;
    // A dish sheet's "Join table to order" before the joining code arrived; or a waiter call
    // that joined the phone silently as "Guest" (P4-T11), which the table then shows as joined.
    let seen = seatStore.asks();
    let calls = seatStore.joinsByCall();
    return seatStore.subscribe(() => {
      if (seatStore.asks() !== seen) {
        seen = seatStore.asks();
        setOpenFirst(true);
        setWanted(true);
      }
      if (seatStore.joinsByCall() !== calls) {
        calls = seatStore.joinsByCall();
        setWanted(true);
      }
    });
  }, [orderingMode]);

  useEffect(() => {
    if (orderingMode === 'browse_only') return;
    let gone = false;
    const load = () => {
      loadOrdering()
        .then((module) => {
          if (!gone) setOrdering(() => module.TableOrdering);
        })
        .catch(() => {
          // Offline: the pill stays; ordering needs the connection anyway (ADR-061).
        });
    };
    if (wanted) {
      load();
      return () => {
        gone = true;
      };
    }
    if (!joinedBefore(qrToken)) return;
    const cancel = afterLoadWhenIdle(load);
    return () => {
      gone = true;
      cancel();
    };
  }, [orderingMode, wanted, qrToken]);

  if (orderingMode === 'browse_only') return null;
  if (Ordering) return <Ordering {...props} openFirst={openFirst} />;
  return (
    <TablePill
      label={label}
      people={summary?.participants ?? []}
      // At a staff-entry table the waiter takes the order: joining lets the phone follow it.
      action={t(orderingMode === 'staff_entry' ? 'joinToFollow' : 'join')}
      state="out"
      onPress={() => {
        setOpenFirst(true);
        setWanted(true);
      }}
    />
  );
}
