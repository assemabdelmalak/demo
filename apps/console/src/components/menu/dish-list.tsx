'use client';

import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  MouseSensor,
  type ScreenReaderInstructions,
  TouchSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Clock,
  EyeOff,
  GripVertical,
  ImageIcon,
  Languages,
  MoreVertical,
  Plus,
  TriangleAlert,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, type SyntheticEvent, useEffect, useId, useRef, useState } from 'react';

import { type Currency, formatMoney, type Locale, LOCALES, moneyInputValue } from '@radd/shared';
import {
  Button,
  Checkbox,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  Input,
  Switch,
} from '@radd/ui';

import { useScheduleSummary } from './category-list';

import { useFieldMessage } from '@/components/auth/form-messages';
import { MachineMark } from '@/components/translation/machine-mark';
import { AssetPicture } from '@/components/uploads/asset-picture';
import { localizedName, type MenuCategory } from '@/lib/menu-categories';
import {
  dishPriceRange,
  type DishTab,
  type MenuItem,
  missingNameLocales,
  moveDish,
  quickEditLocale,
  quickEditPatch,
} from '@/lib/menu-items';
import { localesToCheck } from '@/lib/translations';

/** The reader's language as a content language, for money formatting; English otherwise. */
function contentLocale(locale: string): Locale {
  return LOCALES.find((candidate) => candidate === locale) ?? 'en';
}

export interface DishListContext {
  enabledLocales: readonly string[];
  locale: string;
  defaultLocale: Locale;
  currency: Currency;
  /** While a change is being saved, nothing else may move. */
  busy: boolean;
  /** Select mode: rows have checkboxes instead of drag handles. */
  selecting: boolean;
  selected: ReadonlySet<string>;
  onSelect: (ids: readonly string[], selected: boolean) => void;
  /** The category's dishes in their new order, and the one that moved. */
  onMove: (categoryId: string, next: MenuItem[], moved: MenuItem) => void;
  onEdit: (item: MenuItem, tab?: DishTab) => void;
  onDelete: (item: MenuItem) => void;
  onAvailability: (item: MenuItem, isAvailable: boolean) => void;
  /** A quick edit's change; resolves true when saved, so the row closes its form. */
  onQuickSave: (
    item: MenuItem,
    patch: { name?: Record<string, string>; basePriceMinor?: number },
  ) => Promise<boolean>;
}

/**
 * One category's dishes in menu order (P2-T04.b), sorted like the categories: drag a row by its
 * handle (after a short hold on a phone), or with the keyboard, or use Move up and Move down in
 * its menu (WCAG 2.5.7). Each row opens the dish drawer, has the 86 switch, and can be edited in
 * place: its name in one language and its one price.
 */
export function DishGroup({
  category,
  items,
  context,
  onAdd,
}: {
  category: MenuCategory;
  items: readonly MenuItem[];
  context: DishListContext;
  onAdd: () => void;
}) {
  const t = useTranslations('menu.dishes');
  const headingId = useId();
  const { locale, defaultLocale, busy, selecting, selected, onSelect, onMove } = context;
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const categoryName = localizedName(category.name, locale, defaultLocale);
  const byId = (id: UniqueIdentifier) => items.find((item) => item.id === id);
  const nameOf = (id: UniqueIdentifier) =>
    localizedName(byId(id)?.name ?? {}, locale, defaultLocale);
  const positionOf = (id: UniqueIdentifier) => items.findIndex((item) => item.id === id) + 1;
  const total = items.length;
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t('announce.start', { name: nameOf(active.id), position: positionOf(active.id), total }),
    onDragOver: ({ active, over }) =>
      over
        ? t('announce.over', { name: nameOf(active.id), position: positionOf(over.id), total })
        : t('announce.outside', { name: nameOf(active.id) }),
    onDragEnd: ({ active, over }) =>
      over
        ? t('announce.end', { name: nameOf(active.id), position: positionOf(over.id), total })
        : t('announce.cancel', { name: nameOf(active.id) }),
    onDragCancel: ({ active }) => t('announce.cancel', { name: nameOf(active.id) }),
  };
  const screenReaderInstructions: ScreenReaderInstructions = { draggable: t('instructions') };
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const moved = byId(active.id);
    if (!moved || !over || active.id === over.id) return;
    onMove(category.id, moveDish(items, String(active.id), String(over.id)), moved);
  };
  const ids = items.map((item) => item.id);
  const chosen = ids.filter((id) => selected.has(id)).length;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-body font-semibold">
          <bdi>{categoryName}</bdi>{' '}
          <span className="text-caption font-normal text-muted">
            {t('count', { count: items.length })}
          </span>
        </h3>
        {selecting && items.length > 0 ? (
          <label className="flex min-h-11 items-center gap-2 text-small">
            <Checkbox
              checked={chosen === 0 ? false : chosen === items.length ? true : 'indeterminate'}
              onCheckedChange={(checked) => {
                onSelect(ids, checked === true);
              }}
            />
            {t('selectAll', { category: categoryName })}
          </label>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className="text-small text-muted">{t('emptyCategory')}</p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          accessibility={{ announcements, screenReaderInstructions }}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={ids}
            strategy={verticalListSortingStrategy}
            disabled={busy || selecting}
          >
            <ol
              className="flex flex-col gap-2"
              aria-label={t('listLabel', { category: categoryName })}
            >
              {items.map((item, index) => (
                <DishRow
                  key={item.id}
                  item={item}
                  index={index}
                  items={items}
                  categoryId={category.id}
                  context={context}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}
      {selecting ? null : (
        <Button
          type="button"
          variant="secondary"
          className="self-start"
          aria-label={t('addTo', { category: categoryName })}
          onClick={onAdd}
        >
          <Plus aria-hidden="true" />
          {t('add')}
        </Button>
      )}
    </section>
  );
}

function DishRow({
  item,
  index,
  items,
  categoryId,
  context,
}: {
  item: MenuItem;
  index: number;
  items: readonly MenuItem[];
  categoryId: string;
  context: DishListContext;
}) {
  const t = useTranslations('menu.dishes');
  const tLanguage = useTranslations('contentLanguage');
  const {
    enabledLocales,
    locale,
    defaultLocale,
    currency,
    busy,
    selecting,
    selected,
    onSelect,
    onMove,
    onEdit,
    onDelete,
    onAvailability,
  } = context;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, attributes: { roleDescription: t('sortable') } });
  const [quickEdit, setQuickEdit] = useState<'name' | 'price' | null>(null);
  const actions = useRef<HTMLButtonElement>(null);
  const quickEditOpening = useRef(false);
  const switchId = useId();
  const name = localizedName(item.name, locale, defaultLocale);
  const missing = missingNameLocales(item, enabledLocales);
  const schedule = useScheduleSummary(item.availabilitySchedule);
  const price = dishPriceRange(item);
  const free = item.itemTags.includes('free');
  const neighbour = (offset: number) => items[index + offset];
  const moveTo = (offset: number) => {
    const other = neighbour(offset);
    if (other) onMove(categoryId, moveDish(items, item.id, other.id), item);
  };
  const money = (minor: number) => formatMoney(minor, currency, contentLocale(locale));
  const priceText = free
    ? t('free')
    : price.min === price.max
      ? money(price.min)
      : `${money(price.min)} – ${money(price.max)}`;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'relative flex flex-col rounded-card border border-border bg-card p-1',
        isDragging && 'z-10 shadow-lg ring-2 ring-primary',
        !item.isAvailable && 'bg-line/20',
      )}
    >
      <div className="flex items-start gap-1">
        {selecting ? (
          <span className="inline-flex size-11 shrink-0 items-center justify-center">
            <Checkbox
              aria-label={t('selectDish', { name })}
              checked={selected.has(item.id)}
              onCheckedChange={(checked) => {
                onSelect([item.id], checked === true);
              }}
            />
          </span>
        ) : (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={t('drag', { name })}
            className="inline-flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-button text-muted hover:bg-line/40 hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            <GripVertical aria-hidden="true" className="size-5" />
          </button>
        )}
        <div className="mt-0.5 size-11 shrink-0 overflow-hidden rounded-button bg-line/40">
          {item.image ? (
            <AssetPicture
              image={item.image}
              alt=""
              sizes="44px"
              className="size-full object-cover"
            />
          ) : (
            <span className="flex size-full items-center justify-center text-muted">
              <ImageIcon aria-hidden="true" className="size-5" />
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            onEdit(item);
          }}
          className="flex min-h-11 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-button px-2 py-1 text-start hover:bg-line/40"
        >
          <span className="max-w-full truncate font-semibold">{name}</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-muted">
            {price.sizes > 0 ? <span>{t('sizes', { count: price.sizes })}</span> : null}
            {item.isVisible ? null : (
              <span className="inline-flex items-center gap-1">
                <EyeOff aria-hidden="true" className="size-3.5" />
                {t('hidden')}
              </span>
            )}
            {schedule ? (
              <span className="inline-flex items-center gap-1">
                <Clock aria-hidden="true" className="size-3.5" />
                {schedule}
              </span>
            ) : null}
            {item.allergensNeedReview ? (
              <span className="inline-flex items-center gap-1 font-semibold text-danger-text">
                <TriangleAlert aria-hidden="true" className="size-3.5" />
                {/* Confirmed once and changed since (AS §3.5), or never confirmed. */}
                {item.allergensLastConfirmedAt ? t('needsReconfirmation') : t('needsReview')}
              </span>
            ) : null}
            {localesToCheck(item, enabledLocales).length > 0 ? <MachineMark /> : null}
            {missing.map((language) => (
              <span key={language} className="inline-flex items-center gap-1">
                <Languages aria-hidden="true" className="size-3.5" />
                {t('missingName', { language: tLanguage(language) })}
              </span>
            ))}
          </span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={actions}
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('actions', { name })}
            >
              <MoreVertical aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            // Quick edit moves focus into its form; the menu must not take it back.
            onCloseAutoFocus={(event) => {
              if (quickEditOpening.current) event.preventDefault();
              quickEditOpening.current = false;
            }}
          >
            <DropdownMenuItem
              disabled={busy || !neighbour(-1)}
              onSelect={() => {
                moveTo(-1);
              }}
            >
              {t('moveUp')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy || !neighbour(1)}
              onSelect={() => {
                moveTo(1);
              }}
            >
              {t('moveDown')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                quickEditOpening.current = true;
                setQuickEdit('name');
              }}
            >
              {t('quickEdit')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onEdit(item);
              }}
            >
              {t('edit')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onEdit(item, 'allergens');
              }}
            >
              {t('editAllergens')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onEdit(item, 'translations');
              }}
            >
              {t('editTranslations')}
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-danger-text"
              onSelect={() => {
                onDelete(item);
              }}
            >
              {t('delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {/* Under the photo and name, on the row's full width, so price and switch share one line at 360 px. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 ps-12 pe-1">
        {price.sizes > 0 ? (
          <button
            type="button"
            onClick={() => {
              onEdit(item, 'prices');
            }}
            aria-label={t('editSizes', { name, price: priceText })}
            className="min-h-11 rounded-button px-1 text-small font-semibold hover:bg-line/40"
          >
            <bdi>{priceText}</bdi>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setQuickEdit('price');
            }}
            aria-label={t('editPrice', { name, price: priceText })}
            className="min-h-11 rounded-button px-1 text-small font-semibold hover:bg-line/40"
          >
            <bdi>{priceText}</bdi>
          </button>
        )}
        <div className="flex items-center gap-2">
          <label htmlFor={switchId} className="text-caption text-muted">
            {item.isAvailable ? t('available') : t('soldOut')}
          </label>
          <Switch
            id={switchId}
            aria-label={t('availableSwitch', { name })}
            checked={item.isAvailable}
            disabled={busy}
            onCheckedChange={(checked) => {
              onAvailability(item, checked);
            }}
          />
        </div>
      </div>
      {quickEdit ? (
        <QuickEditForm
          item={item}
          focus={quickEdit}
          context={context}
          onDone={() => {
            setQuickEdit(null);
            actions.current?.focus();
          }}
        />
      ) : null}
    </li>
  );
}

/**
 * Editing a dish in place: its name in the reader's language (or the restaurant's default, if
 * the restaurant does not show the reader's) and, for a dish with one price, that price. Enter
 * saves, Escape cancels; anything more is the drawer's.
 */
function QuickEditForm({
  item,
  focus,
  context,
  onDone,
}: {
  item: MenuItem;
  focus: 'name' | 'price';
  context: DishListContext;
  onDone: () => void;
}) {
  const t = useTranslations('menu.dishes');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const { enabledLocales, locale, defaultLocale, currency, onQuickSave } = context;
  const language = quickEditLocale(locale, enabledLocales, defaultLocale);
  const hasPrice = item.variants.length === 0;
  const [name, setName] = useState(item.name[language] ?? '');
  const [price, setPrice] = useState(moneyInputValue(item.basePriceMinor, currency));
  const [error, setError] = useState<{ field: 'name' | 'price'; code: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const priceInput = useRef<HTMLInputElement>(null);

  // The owner asked to change this (the row's menu or its price), so the form takes focus.
  useEffect(() => {
    (focus === 'price' ? priceInput : nameInput).current?.select();
  }, [focus]);

  const cancelOnEscape = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    onDone();
  };

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const result = quickEditPatch(
      item,
      { locale: language, name, price: hasPrice ? price : null },
      { defaultLocale, currency },
    );
    if (!result.ok) {
      setError({ field: result.field, code: result.code });
      return;
    }
    setError(null);
    if (Object.keys(result.patch).length === 0) {
      onDone();
      return;
    }
    setSaving(true);
    const saved = await onQuickSave(item, result.patch);
    setSaving(false);
    if (saved) onDone();
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-3 border-t border-border p-2 sm:flex-row sm:items-end"
    >
      <Field
        label={t('quickName', { language: tLanguage(language) })}
        error={error?.field === 'name' ? message('dishName', { type: error.code }) : undefined}
        className="min-w-0 sm:flex-1"
      >
        {(wiring) => (
          <Input
            {...wiring}
            lang={language}
            dir={language === 'ar' ? 'rtl' : 'ltr'}
            autoComplete="off"
            ref={nameInput}
            onKeyDown={cancelOnEscape}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        )}
      </Field>
      {hasPrice ? (
        <Field
          label={t('quickPrice', { currency })}
          error={error?.field === 'price' ? message('price', { type: error.code }) : undefined}
          className="sm:w-36"
        >
          {(wiring) => (
            <Input
              {...wiring}
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              ref={priceInput}
              onKeyDown={cancelOnEscape}
              value={price}
              onChange={(event) => {
                setPrice(event.target.value);
              }}
            />
          )}
        </Field>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {t('quickSave')}
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          {t('quickCancel')}
        </Button>
      </div>
    </form>
  );
}
