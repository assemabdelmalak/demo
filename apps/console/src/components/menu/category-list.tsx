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
import { Clock, EyeOff, GripVertical, Languages, MoreVertical } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@radd/ui';

import { MachineMark } from '@/components/translation/machine-mark';
import {
  dayRuns,
  type KitchenStation,
  localizedName,
  type MenuCategory,
  moveCategory,
  weekdayName,
} from '@/lib/menu-categories';
import { localesToCheck } from '@/lib/translations';

interface ListProps {
  categories: readonly MenuCategory[];
  stations: readonly KitchenStation[];
  enabledLocales: readonly string[];
  locale: string;
  defaultLocale: string;
  /** While a new order is being saved, nothing else may move. */
  busy: boolean;
  /** The categories in their new order, and the one that moved. */
  onMove: (next: MenuCategory[], moved: MenuCategory) => void;
  onEdit: (category: MenuCategory) => void;
  onDelete: (category: MenuCategory) => void;
}

/**
 * The categories in menu order (P2-T03). Drag a row by its handle with a mouse or a finger
 * (after a short hold, so scrolling still works), or with the keyboard: focus the handle, Space
 * to lift, arrows to move, Space to drop, Escape to cancel. Every row's menu also has Move up and
 * Move down, for anyone who cannot drag (WCAG 2.5.7). Rows stack vertically, so right-to-left
 * needs no mirroring; announcements are in the reader's language.
 */
export function CategoryList(props: ListProps) {
  const { categories, locale, defaultLocale, busy, onMove } = props;
  const t = useTranslations('menu.categories');
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const byId = (id: UniqueIdentifier) => categories.find((category) => category.id === id);
  const nameOf = (id: UniqueIdentifier) =>
    localizedName(byId(id)?.name ?? {}, locale, defaultLocale);
  const positionOf = (id: UniqueIdentifier) =>
    categories.findIndex((category) => category.id === id) + 1;
  const total = categories.length;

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
    onMove(moveCategory(categories, String(active.id), String(over.id)), moved);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      accessibility={{ announcements, screenReaderInstructions }}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={categories.map((category) => category.id)}
        strategy={verticalListSortingStrategy}
        disabled={busy}
      >
        <ol className="flex flex-col gap-2" aria-label={t('listLabel')}>
          {categories.map((category, index) => (
            <CategoryRow key={category.id} {...props} category={category} index={index} />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function CategoryRow({
  category,
  index,
  categories,
  stations,
  enabledLocales,
  locale,
  defaultLocale,
  busy,
  onMove,
  onEdit,
  onDelete,
}: ListProps & { category: MenuCategory; index: number }) {
  const t = useTranslations('menu.categories');
  const tLanguage = useTranslations('contentLanguage');
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: category.id, attributes: { roleDescription: t('sortable') } });
  const name = localizedName(category.name, locale, defaultLocale);
  const station = stations.find((candidate) => candidate.id === category.kitchenStationId);
  const missing = enabledLocales.filter((language) => !category.name[language]?.trim());
  const schedule = useScheduleSummary(category.availabilitySchedule);
  const neighbour = (offset: number) => categories[index + offset];
  const moveTo = (offset: number) => {
    const other = neighbour(offset);
    if (other) onMove(moveCategory(categories, category.id, other.id), category);
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'relative flex items-center gap-1 rounded-card border border-border bg-card p-1',
        isDragging && 'z-10 shadow-lg ring-2 ring-primary',
      )}
    >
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
      <button
        type="button"
        onClick={() => {
          onEdit(category);
        }}
        className="flex min-h-11 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-button px-2 py-1.5 text-start hover:bg-line/40"
      >
        <span className="max-w-full truncate font-semibold">{name}</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-muted">
          <span>{t('dishes', { count: category.itemCount })}</span>
          {category.isVisible ? null : (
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
          {station ? (
            <span>
              {t('station', { name: localizedName(station.name, locale, defaultLocale) })}
            </span>
          ) : null}
          {localesToCheck(category, enabledLocales).length > 0 ? <MachineMark /> : null}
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
          <Button type="button" variant="ghost" size="icon" aria-label={t('actions', { name })}>
            <MoreVertical aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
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
              onEdit(category);
            }}
          >
            {t('edit')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-danger-text"
            onSelect={() => {
              onDelete(category);
            }}
          >
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/**
 * "Mon–Fri 12:00–16:00; Sat, Sun 10:00–14:00", or null when the category is always offered.
 * Runs of three or more days are shortened to their ends. A pure helper would need the
 * translations passed in, so this stays a hook; the dish rows use it too.
 */
export function useScheduleSummary(schedule: MenuCategory['availabilitySchedule']): string | null {
  const t = useTranslations('menu.categories');
  const locale = useLocale();
  if (!schedule) return null;
  return schedule
    .map((window) => {
      const days =
        window.days.length === 7
          ? t('everyDay')
          : dayRuns(window.days)
              .map((run) => {
                const names = run.map((day) => weekdayName(locale, day, 'short'));
                return run.length > 2
                  ? `${names[0] ?? ''}–${names.at(-1) ?? ''}`
                  : names.join(', ');
              })
              .join(', ');
      // Isolated left to right: in Arabic text a bare "12:00–16:00" would read "16:00–12:00".
      return `${days} \u2066${window.from}–${window.to}\u2069`;
    })
    .join('; ');
}
