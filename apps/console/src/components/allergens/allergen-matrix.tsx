'use client';

import { CircleCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import {
  ALLERGEN_CODES,
  ALLERGEN_STATUSES,
  type AllergenCode,
  allergenName,
  type AllergenStatus,
  type Locale,
  MAX_ORDERED_IDS,
} from '@radd/shared';
import {
  AllergenIcon,
  AllergenStatusIcon,
  Button,
  Checkbox,
  Chip,
  cn,
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@radd/ui';

import { ConfirmAllergensDialog } from './confirm-allergens-dialog';
import { SuggestAllergens } from './suggest-allergens';
import { SuggestionList } from './suggestion-list';
import { useAllergenSaver } from './use-allergen-saver';
import { useBulkSetAllergen, useLoadAllergenMatrix } from './use-allergens-api';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import {
  type AllergenMatrix,
  allergenState,
  chosenCount,
  clampPosition,
  CONFIRM_COLUMN,
  consoleLocale,
  type DishAllergens,
  dishesToSuggest,
  filterMatrix,
  type GridPosition,
  gridMove,
  MATRIX_FILTERS,
  type MatrixFilter,
  matrixCounts,
  nextStatus,
  replaceDishes,
  shownStatus,
  withChange,
} from '@/lib/allergens';
import { type Failure, failureMessage } from '@/lib/auth-errors';
import { localizedName } from '@/lib/menu-categories';

const cellKey = ({ row, col }: GridPosition) => `${String(row)}:${String(col)}`;

/**
 * The allergen matrix (P2-T07.b, ALLERGEN_SAFETY §3.8): every dish against the 14 allergens. A
 * tap moves a cell through contains, may contain, not present and not known, saved as made
 * (ADR-039); a column can be set for the selected dishes at once; each dish is confirmed on its
 * own row, never in bulk. One grid in the tab order: arrow keys move between cells, Enter or
 * Space changes one.
 */
export function AllergenMatrixEditor({
  initial,
  restaurantId,
  defaultLocale,
}: {
  initial: AllergenMatrix;
  restaurantId: string;
  defaultLocale: Locale;
}) {
  const t = useTranslations('allergens');
  const tm = useTranslations('allergens.matrix');
  const tErrors = useTranslations('errors');
  const uiLanguage = useLocale();
  const locale = consoleLocale(uiLanguage);
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const loadMatrix = useLoadAllergenMatrix(restaurantId);
  const bulkSet = useBulkSetAllergen(restaurantId);
  const [items, setItems] = useState(initial.items);
  const [filter, setFilter] = useState<MatrixFilter | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [position, setPosition] = useState<GridPosition>({ row: 0, col: 1 });
  const [bulkAllergen, setBulkAllergen] = useState<AllergenCode | null>(null);
  const [bulkStatus, setBulkStatus] = useState<AllergenStatus | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirming, setConfirming] = useState<DishAllergens | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const cells = useRef(new Map<string, HTMLElement>());
  // The dishes as last rendered, for a confirmation that starts after the saves have answered.
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  });
  const instructionsId = useId();
  const selectAllId = useId();

  const shown = filterMatrix(items, filter);
  const counts = matrixCounts(items);
  const active = clampPosition(position, shown);
  const nameOf = (dish: DishAllergens) => localizedName(dish.name, uiLanguage, defaultLocale);
  const statusText = (status: AllergenStatus | null) =>
    status ? t(`status.${status}`) : t('notChosen');
  const shownSelected = shown.filter((dish) => selected.has(dish.itemId));
  const suggestFor = dishesToSuggest(items, shownSelected);

  const showFailure = (failure: Failure, title?: string) => {
    if (signedOut(failure)) return;
    const { key, values } = failureMessage(failure);
    toast(
      title
        ? { title, description: tErrors(key, values), tone: 'danger' }
        : { title: tErrors(key, values), tone: 'danger' },
    );
  };

  const reload = async () => {
    const result = await loadMatrix();
    if (result.ok) setItems(result.data.items);
    else showFailure(result.failure);
  };

  const saver = useAllergenSaver(restaurantId, {
    onSaved: (saved) => {
      setItems((current) => replaceDishes(current, [saved]));
    },
    onFailed: (_itemId, failure) => {
      showFailure(failure, t('saveFailed'));
      void reload();
    },
  });

  const focusCell = (target: GridPosition | null) => {
    if (!target) return;
    setPosition(target);
    cells.current.get(cellKey(target))?.focus();
  };

  const cycle = (dish: DishAllergens, allergen: AllergenCode) => {
    const row = dish.allergens.find((entry) => entry.allergen === allergen);
    if (!row) return;
    choose(dish, allergen, nextStatus(row));
  };

  const choose = (dish: DishAllergens, allergen: AllergenCode, status: AllergenStatus) => {
    const change = { allergen, status };
    const now = new Date().toISOString();
    setItems((current) =>
      current.map((candidate) =>
        candidate.itemId === dish.itemId ? withChange(candidate, change, now) : candidate,
      ),
    );
    saver.queue(dish.itemId, change);
    setAnnouncement(
      tm('cell', {
        dish: nameOf(dish),
        allergen: allergenName(allergen, locale),
        status: statusText(change.status),
      }),
    );
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (!active) return;
    const next = gridMove(active, event.key, shown, {
      rtl: uiLanguage === 'ar',
      ctrl: event.ctrlKey || event.metaKey,
    });
    if (!next) return;
    event.preventDefault();
    focusCell(next);
  };

  const openConfirm = async (dish: DishAllergens) => {
    // Whatever waits is sent first, so the summary is the dish exactly as saved.
    const answer = (await saver.flush()).get(dish.itemId);
    if (answer === null) return;
    const saved = answer ?? latest.current.find((candidate) => candidate.itemId === dish.itemId);
    if (saved?.allSet && !saved.confirmed) setConfirming(saved);
  };

  const applyBulk = async () => {
    if (!bulkAllergen || !bulkStatus || shownSelected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    await saver.flush();
    const ids = shownSelected.map((dish) => dish.itemId);
    const saved: DishAllergens[] = [];
    let failure: Failure | null = null;
    for (let start = 0; start < ids.length && !failure; start += MAX_ORDERED_IDS) {
      const result = await bulkSet({
        itemIds: ids.slice(start, start + MAX_ORDERED_IDS),
        allergen: bulkAllergen,
        status: bulkStatus,
      });
      if (result.ok) saved.push(...result.data.items);
      else failure = result.failure;
    }
    setItems((current) => replaceDishes(current, saved));
    setBulkBusy(false);
    if (failure) {
      showFailure(failure);
      await reload();
      return;
    }
    const done = tm('bulkDone', {
      allergen: allergenName(bulkAllergen, locale),
      status: statusText(bulkStatus),
      count: ids.length,
    });
    toast({ title: done, tone: 'success' });
    setAnnouncement(done);
    setSelected(new Set());
  };

  if (items.length === 0) return <p className="text-small">{tm('empty')}</p>;

  const allShownSelected = shown.length > 0 && shownSelected.length === shown.length;
  const tabIndexAt = (row: number, col: number) =>
    active?.row === row && active.col === col ? 0 : -1;
  const register = (row: number, col: number) => (element: HTMLElement | null) => {
    const key = cellKey({ row, col });
    if (element) cells.current.set(key, element);
    else cells.current.delete(key);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-body font-semibold">
        {tm('counts', { confirmed: counts.confirmed, dishes: counts.dishes })}
        <span className="font-normal text-muted">
          {' · '}
          {tm('countsUnknown', { count: counts.hasUnknown })}
        </span>
      </p>

      <div className="max-w-3xl">
        <SuggestAllergens
          restaurantId={restaurantId}
          itemIds={suggestFor}
          label={
            shownSelected.length > 0
              ? t('suggest.forSelected', { count: suggestFor.length })
              : t('suggest.forUnconfirmed', { count: suggestFor.length })
          }
          blocked={suggestFor.length === 0 ? t('suggest.allConfirmed') : null}
          onDone={async () => {
            await saver.flush();
            await reload();
          }}
        />
      </div>
      <SuggestionList
        items={items}
        nameOf={nameOf}
        defaultLocale={defaultLocale}
        onAccept={choose}
        onEmptied={() => {
          focusCell(active);
        }}
      />

      <div role="group" aria-label={tm('filter')} className="flex flex-wrap gap-2">
        {[null, ...MATRIX_FILTERS].map((name) => (
          <Chip
            key={name ?? 'all'}
            selected={filter === name}
            onClick={() => {
              setFilter(name);
              setSelected(new Set());
            }}
          >
            {tm(`filters.${name ?? 'all'}`)}
          </Chip>
        ))}
      </div>

      <section aria-label={tm('legend')} className="flex flex-col gap-1">
        <p className="text-caption font-semibold text-muted" aria-hidden="true">
          {tm('legend')}
        </p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-small">
          {ALLERGEN_STATUSES.map((status) => (
            <li key={status} className="inline-flex items-center gap-1.5">
              <AllergenStatusIcon status={status} className="size-4" />
              {t(`status.${status}`)}
            </li>
          ))}
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="w-4 text-center text-muted">
              –
            </span>
            {t('notChosen')}
          </li>
        </ul>
      </section>

      {shown.length === 0 ? (
        <p className="text-small">{tm('emptyFilter')}</p>
      ) : (
        <>
          <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex min-h-11 items-center gap-2 text-small">
              <Checkbox
                id={selectAllId}
                checked={
                  allShownSelected ? true : shownSelected.length > 0 ? 'indeterminate' : false
                }
                onCheckedChange={(checked) => {
                  setSelected(
                    checked === true ? new Set(shown.map((dish) => dish.itemId)) : new Set(),
                  );
                }}
              />
              <label htmlFor={selectAllId}>{tm('selectAll')}</label>
            </span>
          </div>

          {shownSelected.length > 0 ? (
            <div className="flex flex-col gap-3 rounded-card border border-border p-3">
              <p className="text-small font-semibold" role="status">
                {tm('selected', { count: shownSelected.length })}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tm('bulkAllergen')}>
                  {(wiring) => (
                    <Select
                      value={bulkAllergen ?? ''}
                      onValueChange={(value) => {
                        setBulkAllergen(value as AllergenCode);
                      }}
                    >
                      <SelectTrigger {...wiring}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ALLERGEN_CODES.map((code) => (
                          <SelectItem key={code} value={code}>
                            {allergenName(code, locale)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field label={tm('bulkStatus')}>
                  {(wiring) => (
                    <Select
                      value={bulkStatus ?? ''}
                      onValueChange={(value) => {
                        setBulkStatus(value as AllergenStatus);
                      }}
                    >
                      <SelectTrigger {...wiring}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ALLERGEN_STATUSES.map((status) => (
                          <SelectItem key={status} value={status}>
                            {t(`status.${status}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  aria-disabled={!bulkAllergen || !bulkStatus || bulkBusy}
                  onClick={() => void applyBulk()}
                >
                  {tm('bulkApply')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setSelected(new Set());
                  }}
                >
                  {tm('clearSelection')}
                </Button>
              </div>
            </div>
          ) : null}

          <p id={instructionsId} className="text-caption text-muted">
            {tm('instructions')}
          </p>
          {/* The grid scrolls sideways on its own, so the page never does; the dish stays put. */}
          <div className="max-w-full overflow-x-auto rounded-card border border-border">
            <table
              role="grid"
              aria-label={tm('gridLabel')}
              aria-describedby={instructionsId}
              className="border-separate border-spacing-0 text-small"
              onKeyDown={onGridKeyDown}
            >
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="sticky start-0 z-20 min-w-36 border-b border-border bg-surface p-2 text-start align-bottom font-semibold"
                  >
                    {tm('dish')}
                  </th>
                  {ALLERGEN_CODES.map((code) => (
                    <th
                      key={code}
                      scope="col"
                      className="w-18 min-w-18 border-b border-border p-1 align-bottom font-normal"
                    >
                      <span className="flex flex-col items-center gap-1 text-center text-caption leading-tight">
                        <AllergenIcon allergen={code} className="size-5" />
                        {allergenName(code, locale)}
                      </span>
                    </th>
                  ))}
                  <th
                    scope="col"
                    className="min-w-36 border-b border-border p-2 text-start align-bottom font-semibold"
                  >
                    {tm('state')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((dish, row) => {
                  const name = nameOf(dish);
                  const state = allergenState(dish);
                  return (
                    <tr key={dish.itemId} className="group">
                      <th
                        scope="row"
                        className="sticky start-0 z-10 border-b border-border bg-surface p-2 text-start font-normal group-last:border-b-0"
                      >
                        <span className="flex items-center gap-3">
                          <Checkbox
                            ref={register(row, 0)}
                            tabIndex={tabIndexAt(row, 0)}
                            onFocus={() => {
                              setPosition({ row, col: 0 });
                            }}
                            aria-label={tm('selectDish', { dish: name })}
                            checked={selected.has(dish.itemId)}
                            onCheckedChange={(checked) => {
                              setSelected((current) => {
                                const next = new Set(current);
                                if (checked === true) next.add(dish.itemId);
                                else next.delete(dish.itemId);
                                return next;
                              });
                            }}
                          />
                          <span className="line-clamp-2 max-w-40 font-semibold">
                            <bdi>{name}</bdi>
                          </span>
                        </span>
                      </th>
                      {ALLERGEN_CODES.map((code, index) => {
                        const entry = dish.allergens.find(
                          (candidate) => candidate.allergen === code,
                        );
                        const status = entry ? shownStatus(entry) : null;
                        const col = index + 1;
                        return (
                          <td
                            key={code}
                            role="gridcell"
                            className="border-b border-border p-0 text-center group-last:border-b-0"
                          >
                            <button
                              ref={register(row, col)}
                              type="button"
                              tabIndex={tabIndexAt(row, col)}
                              onFocus={() => {
                                setPosition({ row, col });
                              }}
                              onClick={() => {
                                cycle(dish, code);
                              }}
                              aria-label={tm('cell', {
                                dish: name,
                                allergen: allergenName(code, locale),
                                status: statusText(status),
                              })}
                              title={statusText(status)}
                              className="inline-flex size-11 items-center justify-center rounded-button hover:bg-line/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            >
                              {status ? (
                                <AllergenStatusIcon status={status} className="size-5" />
                              ) : (
                                <span aria-hidden="true" className="text-muted">
                                  –
                                </span>
                              )}
                            </button>
                          </td>
                        );
                      })}
                      <td
                        role="gridcell"
                        className="border-b border-border p-2 group-last:border-b-0"
                      >
                        {state === 'confirmed' ? (
                          <span className="inline-flex items-center gap-1.5">
                            <CircleCheck
                              aria-hidden="true"
                              className="size-4 shrink-0 text-allergen-free"
                            />
                            {tm('rowConfirmed')}
                          </span>
                        ) : (
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span
                              className={cn(state === 'needs_reconfirmation' && 'font-semibold')}
                            >
                              {state === 'needs_reconfirmation'
                                ? tm('rowNeedsReconfirmation')
                                : tm('rowChosen', { count: chosenCount(dish) })}
                            </span>
                            <Button
                              ref={register(row, CONFIRM_COLUMN)}
                              type="button"
                              size="sm"
                              variant="secondary"
                              tabIndex={tabIndexAt(row, CONFIRM_COLUMN)}
                              onFocus={() => {
                                setPosition({ row, col: CONFIRM_COLUMN });
                              }}
                              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                              aria-disabled={!dish.allSet}
                              aria-label={t('confirmFor', { name })}
                              onClick={() => {
                                if (dish.allSet) void openConfirm(dish);
                              }}
                            >
                              {tm('confirmRow')}
                            </Button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {saver.busy ? t('saving') : announcement}
      </p>

      <ConfirmAllergensDialog
        dish={confirming}
        restaurantId={restaurantId}
        defaultLocale={defaultLocale}
        onClose={() => {
          setConfirming(null);
        }}
        onConfirmed={(confirmed) => {
          setConfirming(null);
          const next = replaceDishes(latest.current, [confirmed]);
          setItems(next);
          // The row's Confirm button is gone: focus stays on the row, on its last allergen.
          const target = active ? clampPosition(active, filterMatrix(next, filter)) : null;
          requestAnimationFrame(() => {
            focusCell(target);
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
