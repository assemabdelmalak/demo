'use client';

import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  MouseSensor,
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
import { FileSpreadsheet, GripVertical, MoreVertical, RotateCw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { ASSET_UPLOAD_RULES } from '@radd/shared';
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@radd/ui';

import { type MenuPage, pageNumbers } from '@/lib/import-pages';
import { formatNumber } from '@/lib/numbers';
import { uploadProblemKey } from '@/lib/uploads';

const PHOTO_MB = ASSET_UPLOAD_RULES.menu_page.maxBytes / (1024 * 1024);

interface ListProps {
  pages: readonly MenuPage[];
  /** While files are opened or uploaded, the list stays as it is. */
  busy: boolean;
  onMove: (page: MenuPage, overId: string) => void;
  onTurn: (page: MenuPage, name: string) => void;
  onRemove: (page: MenuPage, name: string) => void;
}

/** "Page 3", or "Pages 3 to 5" for a CSV file. */
export function usePageName() {
  const t = useTranslations('imports.compose');
  return ({ from, to }: { from: number; to: number }) =>
    from === to ? t('page', { number: from }) : t('pages', { from, to });
}

/**
 * The pages in the menu's order (P6-T03.a). As the categories (P2-T03): dragged by the handle with a mouse,
 * a finger or the keyboard, or moved with the row's menu (WCAG 2.5.7).
 */
export function PageList(props: ListProps) {
  const { pages, busy, onMove } = props;
  const t = useTranslations('imports.compose');
  const tList = useTranslations('menu.categories.announce');
  const nameFor = usePageName();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const numbers = pageNumbers(pages);
  const names = numbers.map(nameFor);
  const at = (id: UniqueIdentifier) => pages.findIndex((page) => page.id === id);
  const nameOf = (id: UniqueIdentifier) => names[at(id)] ?? '';
  const total = pages.length;
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      tList('start', { name: nameOf(active.id), position: at(active.id) + 1, total }),
    onDragOver: ({ active, over }) =>
      over
        ? tList('over', { name: nameOf(active.id), position: at(over.id) + 1, total })
        : tList('outside', { name: nameOf(active.id) }),
    onDragEnd: ({ active, over }) =>
      over
        ? tList('end', { name: nameOf(active.id), position: at(over.id) + 1, total })
        : tList('cancel', { name: nameOf(active.id) }),
    onDragCancel: ({ active }) => tList('cancel', { name: nameOf(active.id) }),
  };
  const drop = ({ active, over }: DragEndEvent) => {
    const page = pages[at(active.id)];
    if (page && over && active.id !== over.id) onMove(page, String(over.id));
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t('instructions') },
      }}
      onDragEnd={drop}
    >
      <SortableContext
        items={pages.map(({ id }) => id)}
        strategy={verticalListSortingStrategy}
        disabled={busy}
      >
        <ol className="flex flex-col gap-2" aria-label={t('listLabel')}>
          {pages.map((page, index) => (
            <PageRow
              key={page.id}
              {...props}
              page={page}
              name={names[index] ?? ''}
              before={pages[index - 1]}
              after={pages[index + 1]}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function PageRow({
  page,
  name,
  before,
  after,
  busy,
  onMove,
  onTurn,
  onRemove,
}: ListProps & {
  page: MenuPage;
  name: string;
  before: MenuPage | undefined;
  after: MenuPage | undefined;
}) {
  const t = useTranslations('imports.compose');
  const tList = useTranslations('menu.categories');
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: page.id, attributes: { roleDescription: t('sortable') } });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-upload-status={page.upload.status}
      className={cn(
        'relative flex flex-col gap-2 rounded-card border border-border bg-card p-1',
        page.upload.status === 'failed' && 'border-danger-text',
        isDragging && 'z-10 shadow-lg ring-2 ring-primary',
      )}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={tList('drag', { name })}
          className="inline-flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-button text-muted hover:bg-line/40 hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          <GripVertical aria-hidden="true" className="size-5" />
        </button>
        <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-input bg-line/40">
          {page.thumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local file (blob URL), nothing to optimise
            <img
              src={page.thumb}
              alt=""
              className="size-16 object-contain transition-transform motion-reduce:transition-none"
              style={{ transform: `rotate(${String(page.turn)}deg)` }}
            />
          ) : (
            <FileSpreadsheet aria-hidden="true" className="size-7 text-muted" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col ps-1">
          <span className="font-semibold">{name}</span>
          <span className="truncate text-caption text-muted">
            <bdi>{page.filename}</bdi>
          </span>
          <UploadState page={page} />
        </span>
        {page.source === 'photo' ? (
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            disabled={busy}
            aria-label={t('turn', { name })}
            onClick={() => {
              onTurn(page, name);
            }}
          >
            <RotateCw aria-hidden="true" />
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              disabled={busy}
              aria-label={tList('actions', { name })}
            >
              <MoreVertical aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={!before}
              onSelect={() => {
                if (before) onMove(page, before.id);
              }}
            >
              {tList('moveUp')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!after}
              onSelect={() => {
                if (after) onMove(page, after.id);
              }}
            >
              {tList('moveDown')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-danger-text"
              onSelect={() => {
                onRemove(page, name);
              }}
            >
              {t('remove')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <UploadProblemText page={page} />
    </li>
  );
}

function UploadState({ page: { upload } }: { page: MenuPage }) {
  const t = useTranslations('imports.compose');
  const locale = useLocale();
  if (upload.status === 'done') {
    return <span className="text-caption text-muted">{t('uploaded')}</span>;
  }
  if (upload.status !== 'working') return null;
  return (
    <span className="text-caption text-muted">
      {upload.fraction === null
        ? t('preparing')
        : t('uploading', { percent: formatNumber(Math.round(upload.fraction * 100), locale) })}
    </span>
  );
}

function UploadProblemText({ page: { source, upload } }: { page: MenuPage }) {
  const t = useTranslations('imports');
  const tUpload = useTranslations('upload.problem');
  const locale = useLocale();
  if (upload.status !== 'failed') return null;
  const key = uploadProblemKey(upload.problem);
  if (!key) return null;
  return (
    <p className="px-2 pb-1 text-small text-danger-text">
      {source === 'table' && upload.problem.kind === 'failed'
        ? t('csvProblem')
        : tUpload(key, { limit: formatNumber(PHOTO_MB, locale) })}
    </p>
  );
}
