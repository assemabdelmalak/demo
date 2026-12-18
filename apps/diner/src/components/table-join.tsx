'use client';

import { useTranslations } from 'next-intl';
import { type ComponentType, useEffect, useState } from 'react';

import { type OrderingMode, type PublicSessionSummary } from '@radd/shared';

import { type TableOrderingProps } from '@/components/table-ordering';
import { TablePill } from '@/components/table-pill';
import { seatStore } from '@/lib/seat';

export interface TableJoinProps {
  qrToken: string;
  /** The table's label ("5", "T3"). */
  label: string;
  /** The table's mode: the live session's, else the restaurant's (ADR-059). */
  orderingMode: OrderingMode;
  /** The table's live session as anyone with its code sees it; null when nobody joined. */
  summary: PublicSessionSummary | null;
  apiUrl: string;
}

/** The joining code, loaded after the page is interactive and only on a table's page (ADR-061). */
const loadOrdering = () => import('./table-ordering');

/**
 * The table's place on its menu (P4-T02.b, GROUP_ORDERING §4): the pill with the people at the
 * table, and joining. The page's first JavaScript holds only this and the pill; the join sheet,
 * the waiting screen, the host's prompts and the live session (`useTableSession` and its socket)
 * come with `import()` once the menu is interactive. A tap on the pill before then opens the join
 * sheet as soon as they arrive. A browse-only restaurant shows no pill: nobody joins there (GO §2).
 */
export function TableJoin(props: TableJoinProps) {
  const t = useTranslations('table');
  const { orderingMode, summary, label } = props;
  const [Ordering, setOrdering] = useState<ComponentType<TableOrderingProps> | null>(null);
  const [openFirst, setOpenFirst] = useState(false);

  // The dish sheet reads where the diner sits; leaving the table's page leaves the table.
  useEffect(() => {
    seatStore.sit(orderingMode, false);
    return () => {
      seatStore.clear();
    };
  }, [orderingMode]);

  useEffect(() => {
    if (orderingMode === 'browse_only') return;
    let gone = false;
    // A dish sheet's "Join table to order" before the joining code arrived.
    let seen = seatStore.asks();
    const stop = seatStore.subscribe(() => {
      if (seatStore.asks() !== seen) {
        seen = seatStore.asks();
        setOpenFirst(true);
      }
    });
    loadOrdering()
      .then((module) => {
        if (!gone) setOrdering(() => module.TableOrdering);
      })
      .catch(() => {
        // Offline: the pill stays; ordering needs the connection anyway (ADR-061).
      });
    return () => {
      gone = true;
      stop();
    };
  }, [orderingMode]);

  if (orderingMode === 'browse_only') return null;
  if (Ordering) return <Ordering {...props} openFirst={openFirst} />;
  return (
    <TablePill
      label={label}
      people={summary?.participants ?? []}
      action={t('join')}
      state="loading"
      onPress={() => {
        setOpenFirst(true);
      }}
    />
  );
}
