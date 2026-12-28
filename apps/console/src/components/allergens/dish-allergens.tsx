'use client';

import { CircleCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';

import { ALLERGEN_STATUSES, allergenName, type AllergenStatus, type Locale } from '@radd/shared';
import {
  Alert,
  AllergenIcon,
  AllergenStatusIcon,
  Button,
  cn,
  Field,
  SegmentedControl,
  SegmentedControlItem,
  Skeleton,
  Textarea,
  useToast,
} from '@radd/ui';

import { ConfirmAllergensDialog } from './confirm-allergens-dialog';
import { SuggestAllergens } from './suggest-allergens';
import { SuggestionChip } from './suggestion-chip';
import { useAllergenSaver } from './use-allergen-saver';
import { useLoadDishAllergens, useLoadItem } from './use-allergens-api';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import {
  type AllergenChange,
  allergenState,
  chosenCount,
  consoleLocale,
  type DishAllergen,
  type DishAllergens,
  itemFieldsOf,
  notesFromForm,
  notesToForm,
  shownStatus,
  suggestionFor,
  withChange,
} from '@/lib/allergens';
import { type Failure, failureMessage, isCode, type Result } from '@/lib/auth-errors';
import { basisDiffers, type MenuItem } from '@/lib/menu-items';
import { formatDateTime } from '@/lib/numbers';
import { type LocalizedForm } from '@/lib/restaurant-settings';

type BasisChange = 'description' | 'ingredients' | 'options';
export type DishAllergenFields = ReturnType<typeof itemFieldsOf>;

/**
 * The dish drawer's Allergens tab (P2-T07.b, ALLERGEN_SAFETY §3): the 14 allergens in §1 order,
 * each with a four-way choice, any suggestion as a chip to accept (never chosen for the owner),
 * and an owner's note per language; then the dish's confirmation. Choices are saved as they are
 * made (ADR-039); confirming vouches for the dish as saved, so it waits while the drawer holds an
 * unsaved change to what a confirmation covers.
 */
export function DishAllergens({
  item,
  restaurantId,
  defaultLocale,
  enabledLocales,
  timeZone,
  blockedBy,
  onItemChanged,
  onGone,
}: {
  item: MenuItem;
  restaurantId: string;
  defaultLocale: Locale;
  enabledLocales: readonly Locale[];
  timeZone: string;
  /** Unsaved changes in the drawer to what a confirmation covers. */
  blockedBy: readonly BasisChange[];
  /** The dish's confirmation or version changed: the menu editor updates its copy. */
  onItemChanged: (itemId: string, fields: DishAllergenFields) => void;
  /** The dish no longer exists, or the page's copy is out of date: the editor reloads. */
  onGone: () => Promise<void>;
}) {
  const t = useTranslations('allergens');
  const tErrors = useTranslations('errors');
  const uiLanguage = useLocale();
  const locale = consoleLocale(uiLanguage);
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const load = useLoadDishAllergens(restaurantId);
  const loadItem = useLoadItem(restaurantId);
  const [dish, setDish] = useState<DishAllergens | null>(null);
  const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
  // Someone else changed what a confirmation covers since the drawer opened: confirming here
  // would vouch for a recipe the owner is not looking at.
  const [outdated, setOutdated] = useState(false);
  const [confirming, setConfirming] = useState<DishAllergens | null>(null);
  const [opening, setOpening] = useState(false);
  const stateId = useId();
  const hintId = useId();

  const settle = async (result: Result<DishAllergens>) => {
    if (result.ok) {
      setLoadFailure(null);
      setDish(result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (isCode(result.failure, 'NOT_FOUND')) {
      await onGone();
      return;
    }
    setLoadFailure(result.failure);
  };
  const settleFirstLoad = useEffectEvent(settle);
  const reload = async () => {
    await settle(await load(item.id));
  };

  useEffect(() => {
    let current = true;
    void load(item.id).then(async (result) => {
      if (current) await settleFirstLoad(result);
    });
    return () => {
      current = false;
    };
  }, [load, item.id]);

  const saver = useAllergenSaver(restaurantId, {
    onSaved: (saved) => {
      setDish(saved);
      onItemChanged(saved.itemId, itemFieldsOf(saved));
    },
    onFailed: (_itemId, failure) => {
      if (signedOut(failure)) return;
      const { key, values } = failureMessage(failure);
      toast({ title: t('saveFailed'), description: tErrors(key, values), tone: 'danger' });
      void reload();
    },
  });

  const change = (allergenChange: AllergenChange) => {
    setDish((current) =>
      current ? withChange(current, allergenChange, new Date().toISOString()) : current,
    );
    saver.queue(item.id, allergenChange);
  };

  const openConfirm = async () => {
    if (opening) return;
    setOpening(true);
    // Whatever waits is sent first, so the summary is the dish exactly as saved. A failed save
    // reloads the dish instead; the owner looks again before confirming.
    const answer = (await saver.flush()).get(item.id);
    const current = answer === null ? null : await loadItem(item.id);
    setOpening(false);
    if (!current) return;
    if (!current.ok) {
      if (signedOut(current.failure)) return;
      if (isCode(current.failure, 'NOT_FOUND')) {
        await onGone();
        return;
      }
      const { key, values } = failureMessage(current.failure);
      toast({ title: tErrors(key, values), tone: 'danger' });
      return;
    }
    if (basisDiffers(current.data, item)) {
      setOutdated(true);
      return;
    }
    const saved = answer ?? dish;
    if (saved?.allSet && !saved.confirmed) setConfirming(saved);
  };

  if (loadFailure) {
    const { key, values } = failureMessage(loadFailure);
    return (
      <div className="flex flex-col gap-3">
        <Alert tone="danger">
          {t('loadFailed')} {tErrors(key, values)}
        </Alert>
        <Button
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => {
            setLoadFailure(null);
            void reload();
          }}
        >
          <RefreshCw aria-hidden="true" />
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!dish) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <p className="sr-only">{t('loading')}</p>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-20 w-full" />
        ))}
      </div>
    );
  }

  const state = allergenState(dish);
  const blocked = blockedBy.length > 0;
  const canConfirm = dish.allSet && !blocked && !outdated && !opening;
  const date = (iso: string | null) => (iso ? formatDateTime(iso, uiLanguage, timeZone) : '');
  const listed = (names: readonly BasisChange[]) =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(
      names.map((name) => t(`allergenChange.${name}`)),
    );
  const changes = listed(blockedBy);
  // AI reads the dish as saved; it never reads the options, which have allergens of their own.
  const unread = blockedBy.filter((name) => name !== 'options');

  return (
    <div className="flex flex-col gap-5">
      <p className="text-small text-muted">{t('intro')}</p>

      <div
        id={stateId}
        tabIndex={-1}
        className={cn(
          'flex items-start gap-3 rounded-allergen border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring',
          state === 'confirmed' ? 'border-allergen-free' : 'border-allergen-may-contain',
        )}
      >
        {state === 'confirmed' ? (
          <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-allergen-free" />
        ) : (
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-allergen-may-contain"
          />
        )}
        <div className="flex flex-col gap-1">
          <p className="font-semibold">{t(`state.${state}`)}</p>
          <p className="text-small">
            {t(`stateBody.${state}`, {
              date: date(dish.allergensConfirmedAt ?? dish.allergensLastConfirmedAt),
              count: chosenCount(dish),
            })}
          </p>
        </div>
      </div>

      {outdated ? (
        <Alert tone="info">
          <span className="flex flex-col items-start gap-2">
            {t('outdated')}
            <Button type="button" variant="secondary" onClick={() => void onGone()}>
              <RefreshCw aria-hidden="true" />
              {t('reload')}
            </Button>
          </span>
        </Alert>
      ) : null}

      {state === 'confirmed' ? null : (
        <SuggestAllergens
          restaurantId={restaurantId}
          itemIds={[item.id]}
          label={t('suggest.action')}
          blocked={unread.length > 0 ? t('suggest.saveFirst', { changes: listed(unread) }) : null}
          onDone={async () => {
            await saver.flush();
            await reload();
          }}
        />
      )}

      <ul className="flex flex-col gap-3">
        {dish.allergens.map((row) => (
          <li key={row.allergen}>
            <AllergenRow
              row={row}
              locale={locale}
              enabledLocales={enabledLocales}
              defaultLocale={defaultLocale}
              uiLanguage={uiLanguage}
              onChange={change}
            />
          </li>
        ))}
      </ul>

      <p className="text-small text-muted" role="status" aria-live="polite">
        {saver.busy ? t('saving') : ''}
      </p>

      {state === 'confirmed' ? null : (
        <div className="flex flex-col gap-2">
          {blocked || !dish.allSet ? (
            <p id={hintId} className="text-small">
              {blocked ? t('saveFirst', { changes }) : t('chooseAll')}
            </p>
          ) : null}
          <Button
            type="button"
            className="self-start aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={!canConfirm}
            aria-describedby={blocked || !dish.allSet ? hintId : undefined}
            onClick={() => {
              if (canConfirm) void openConfirm();
            }}
          >
            {t('confirm')}
          </Button>
        </div>
      )}

      <ConfirmAllergensDialog
        dish={confirming}
        restaurantId={restaurantId}
        defaultLocale={defaultLocale}
        onClose={() => {
          setConfirming(null);
        }}
        onConfirmed={(confirmed) => {
          setConfirming(null);
          setDish(confirmed);
          onItemChanged(confirmed.itemId, itemFieldsOf(confirmed));
          // The button is gone; the confirmation's line is where the owner reads the result.
          requestAnimationFrame(() => {
            document.getElementById(stateId)?.focus();
          });
        }}
        onStale={async () => {
          setConfirming(null);
          await reload();
        }}
      />
    </div>
  );
}

/** One allergen: its icon and name, the four statuses, any suggestion, and its note. */
function AllergenRow({
  row,
  locale,
  enabledLocales,
  defaultLocale,
  uiLanguage,
  onChange,
}: {
  row: DishAllergen;
  locale: Locale;
  enabledLocales: readonly Locale[];
  defaultLocale: Locale;
  uiLanguage: string;
  onChange: (change: AllergenChange) => void;
}) {
  const t = useTranslations('allergens');
  const id = useId();
  const name = allergenName(row.allergen, locale);
  const shown = shownStatus(row);
  const suggestion = suggestionFor(row);
  const [editingNote, setEditingNote] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const noteText = row.notes?.[uiLanguage] ?? row.notes?.[defaultLocale] ?? null;

  return (
    <div ref={card} className="flex flex-col gap-2 rounded-card border border-border p-3">
      <p id={`${id}-name`} className="flex items-center gap-2 font-semibold">
        <AllergenIcon allergen={row.allergen} className="size-5 shrink-0" />
        {name}
        {shown === null ? (
          <span className="text-caption font-normal text-muted">· {t('notChosen')}</span>
        ) : null}
      </p>
      <SegmentedControl
        aria-labelledby={`${id}-name`}
        value={shown ?? ''}
        onValueChange={(value) => {
          onChange({ allergen: row.allergen, status: value as AllergenStatus });
        }}
        className="grid w-full grid-cols-2 sm:grid-cols-4"
      >
        {ALLERGEN_STATUSES.map((status) => (
          <SegmentedControlItem
            key={status}
            value={status}
            className="h-auto py-1.5 text-center leading-tight"
          >
            <AllergenStatusIcon status={status} tone={shown !== status} />
            {t(`status.${status}`)}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      {shown === 'unknown' ? <p className="text-caption text-muted">{t('unknownHint')}</p> : null}
      {suggestion ? (
        <SuggestionChip
          allergen={row.allergen}
          suggestion={suggestion}
          defaultLocale={defaultLocale}
          onAccept={() => {
            onChange({ allergen: row.allergen, status: suggestion.status });
            // The chip goes: the focus moves to the status it chose.
            requestAnimationFrame(() => {
              card.current
                ?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
                ?.focus();
            });
          }}
        />
      ) : null}
      {editingNote ? (
        <NoteEditor
          allergenLabel={name}
          notes={row.notes}
          enabledLocales={enabledLocales}
          onSave={(notes) => {
            onChange({ allergen: row.allergen, notes });
            setEditingNote(false);
          }}
          onCancel={() => {
            setEditingNote(false);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {noteText ? (
            <p className="text-small" dir="auto">
              {t('note', { note: noteText })}
            </p>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            className="text-small"
            aria-label={`${noteText ? t('editNote') : t('addNote')}: ${name}`}
            onClick={() => {
              setEditingNote(true);
            }}
          >
            {noteText ? t('editNote') : t('addNote')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The owner's note on one allergen, one field per language the menu shows. */
function NoteEditor({
  allergenLabel,
  notes,
  enabledLocales,
  onSave,
  onCancel,
}: {
  allergenLabel: string;
  notes: DishAllergen['notes'];
  enabledLocales: readonly Locale[];
  onSave: (notes: ReturnType<typeof notesFromForm>) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('allergens');
  const tLanguage = useTranslations('contentLanguage');
  const [form, setForm] = useState<LocalizedForm>(() => notesToForm(notes));
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  return (
    <fieldset className="flex flex-col gap-3 rounded-button bg-line/30 p-3">
      <legend className="sr-only">{t('noteFor', { allergen: allergenLabel })}</legend>
      <p className="text-caption text-muted">{t('noteHint')}</p>
      {enabledLocales.map((language, index) => (
        <Field key={language} label={t('noteIn', { language: tLanguage(language) })}>
          {(wiring) => (
            <Textarea
              {...wiring}
              ref={index === 0 ? first : undefined}
              lang={language}
              dir={language === 'ar' ? 'rtl' : 'ltr'}
              rows={2}
              maxLength={300}
              value={form[language]}
              onChange={(event) => {
                setForm((current) => ({ ...current, [language]: event.target.value }));
              }}
            />
          )}
        </Field>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={() => {
            onSave(notesFromForm(form));
          }}
        >
          {t('saveNote')}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('cancelNote')}
        </Button>
      </div>
    </fieldset>
  );
}
