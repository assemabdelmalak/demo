'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type RefObject, useState } from 'react';

import { Button, useToast } from '@radd/ui';

import { useShowImported } from './use-import-api';

import { type Failure } from '@/lib/auth-errors';
import { type ImportedDishes } from '@/lib/menu-import';
import { restaurantPath } from '@/lib/navigation';

/**
 * What the last import added to the menu (P6-T03.c, ADR-078), as the menu has it now, and what is left to
 * do: show the dishes, check their allergens, publish. It stays until the next import, or until the files
 * of this one are deleted.
 */
export function ImportedDishesSummary({
  restaurantId,
  applied,
  onChanged,
  onFailed,
  headingRef,
}: {
  restaurantId: string;
  applied: ImportedDishes;
  onChanged: (applied: ImportedDishes) => void;
  onFailed: (failure: Failure) => Promise<void>;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('imports.applied');
  const { toast } = useToast();
  const showImported = useShowImported(restaurantId);
  const [saving, setSaving] = useState(false);
  const { dishes, hidden, unconfirmed } = applied;

  const show = async () => {
    if (saving) return;
    setSaving(true);
    const result = await showImported(applied.importId);
    setSaving(false);
    if (!result.ok) {
      await onFailed(result.failure);
      return;
    }
    onChanged(result.data);
    toast({ title: t('shown', { count: hidden }), tone: 'success' });
    // The button that was pressed is gone.
    headingRef.current?.focus();
  };

  return (
    <section
      aria-labelledby="import-applied"
      data-testid="import-applied"
      className="flex flex-col gap-4 rounded-card border border-border bg-card p-4"
    >
      <h2
        id="import-applied"
        ref={headingRef}
        tabIndex={-1}
        className="text-title font-semibold outline-none"
      >
        {t('title', { count: dishes })}
      </h2>
      <div className="flex flex-col gap-2 text-small">
        <p>{hidden > 0 ? t('hidden', { count: hidden }) : t('visible')}</p>
        {unconfirmed > 0 ? <p>{t('allergens', { count: unconfirmed })}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {hidden > 0 ? (
          <Button aria-disabled={saving} onClick={() => void show()}>
            {t('show')}
          </Button>
        ) : null}
        {unconfirmed > 0 ? (
          <Button asChild variant="secondary">
            <Link href={restaurantPath(restaurantId, 'allergens')}>{t('toAllergens')}</Link>
          </Button>
        ) : null}
        <Button asChild variant={hidden > 0 ? 'secondary' : 'primary'}>
          <Link href={restaurantPath(restaurantId)}>{t('toMenu')}</Link>
        </Button>
      </div>
    </section>
  );
}
