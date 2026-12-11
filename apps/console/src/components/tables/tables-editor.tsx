'use client';

import { MoreVertical, Plus, Printer } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { tableUrl } from '@radd/shared';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useToast,
} from '@radd/ui';

import { AreaDialog, DeleteAreaDialog } from './area-dialogs';
import { PrintDialog, type PrintRestaurant } from './print-dialog';
import { DeleteTableDialog, RegenerateQrDialog } from './table-dialogs';
import { TableSheet } from './table-sheet';
import { saveBlob, useFloorReload, useQrSvg } from './use-tables-api';

import { QrCode } from '@/components/auth/qr-code';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, failureMessage } from '@/lib/auth-errors';
import { localizedName } from '@/lib/menu-categories';
import {
  type DiningArea,
  type DiningFloor,
  type DiningTable,
  floorSections,
  type FloorSection,
  qrSvgFileName,
  upsertTable,
} from '@/lib/tables';

type TableTarget = { tableId: string | null; areaId: string | null } | null;

/**
 * The tables page (P2-T10.b, ADR-043): the floor by area, each table with its QR code, and the
 * ways to add, change, re-code, delete and print them. What it shows is the API's floor; every
 * change is saved at once and the answer, or a reload, becomes what it shows next.
 */
export function TablesEditor({
  initial,
  restaurant,
  dinerPublicUrl,
}: {
  initial: DiningFloor;
  restaurant: PrintRestaurant;
  dinerPublicUrl: string;
}) {
  const t = useTranslations('tables');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const reload = useFloorReload(restaurant.id);
  const qrSvg = useQrSvg(restaurant.id);
  const [floor, setFloor] = useState(initial);
  const [sheet, setSheet] = useState<TableTarget>(null);
  const [area, setArea] = useState<{ areaId: string | null } | null>(null);
  const [deletingAreaId, setDeletingAreaId] = useState<string | null>(null);
  const [deletingTableId, setDeletingTableId] = useState<string | null>(null);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const findTable = (id: string | null) => floor.tables.find((table) => table.id === id) ?? null;
  const findArea = (id: string | null) =>
    floor.areas.find((candidate) => candidate.id === id) ?? null;
  // The table being edited; if it disappears in a reload, the sheet closes.
  const editing = findTable(sheet?.tableId ?? null);
  const sheetTarget =
    sheet && (sheet.tableId === null || editing) ? { table: editing, areaId: sheet.areaId } : null;
  const editingArea = findArea(area?.areaId ?? null);
  const areaTarget = area && (area.areaId === null || editingArea) ? { area: editingArea } : null;
  const deletingArea = findArea(deletingAreaId);
  const nameOf = (candidate: DiningArea) =>
    localizedName(candidate.name, locale, restaurant.defaultLocale);
  const sections = floorSections(floor);

  const showFailure = (failure: Failure) => {
    if (signedOut(failure)) return;
    const { key, values } = failureMessage(failure);
    toast({ title: tErrors(key, values), tone: 'danger' });
  };

  const refresh = async () => {
    const result = await reload();
    if (result.ok) setFloor(result.data);
    else showFailure(result.failure);
  };

  const downloadSvg = async (table: DiningTable) => {
    const result = await qrSvg(table.id);
    if (result.ok) saveBlob(result.data, qrSvgFileName(table.label));
    else showFailure(result.failure);
  };

  const empty = floor.tables.length === 0 && floor.areas.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={() => {
            setSheet({ tableId: null, areaId: null });
          }}
        >
          <Plus aria-hidden="true" />
          {t('addTable')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setArea({ areaId: null });
          }}
        >
          <Plus aria-hidden="true" />
          {t('addArea')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={floor.tables.length === 0}
          onClick={() => {
            setPrinting(true);
          }}
        >
          <Printer aria-hidden="true" />
          {t('printQr')}
        </Button>
      </div>

      {empty ? <p className="text-body text-muted">{t('empty')}</p> : null}

      {sections.map((section) => (
        <AreaSection
          key={section.area?.id ?? 'none'}
          section={section}
          name={section.area ? nameOf(section.area) : t('noArea')}
          dinerPublicUrl={dinerPublicUrl}
          onAddTable={(areaId) => {
            setSheet({ tableId: null, areaId });
          }}
          onRenameArea={(id) => {
            setArea({ areaId: id });
          }}
          onDeleteArea={setDeletingAreaId}
          onEditTable={(id) => {
            setSheet({ tableId: id, areaId: null });
          }}
          onRegenerate={setRegeneratingId}
          onDownload={(table) => void downloadSvg(table)}
          onDeleteTable={setDeletingTableId}
        />
      ))}

      <TableSheet
        target={sheetTarget}
        areas={floor.areas}
        restaurant={restaurant}
        dinerPublicUrl={dinerPublicUrl}
        onClose={() => {
          setSheet(null);
        }}
        onSaved={(table) => {
          setSheet(null);
          setFloor((current) => upsertTable(current, table));
          // Area counts and the floor order come from the API.
          void refresh();
        }}
        onDelete={(table) => {
          setSheet(null);
          setDeletingTableId(table.id);
        }}
        onGone={refresh}
      />
      <AreaDialog
        target={areaTarget}
        restaurant={restaurant}
        onClose={() => {
          setArea(null);
        }}
        onSaved={async () => {
          setArea(null);
          await refresh();
        }}
      />
      <DeleteAreaDialog
        area={deletingArea}
        name={deletingArea ? nameOf(deletingArea) : ''}
        restaurantId={restaurant.id}
        onClose={() => {
          setDeletingAreaId(null);
        }}
        onDeleted={async () => {
          setDeletingAreaId(null);
          await refresh();
        }}
      />
      <RegenerateQrDialog
        table={findTable(regeneratingId)}
        restaurantId={restaurant.id}
        onClose={() => {
          setRegeneratingId(null);
        }}
        onDone={(table) => {
          setRegeneratingId(null);
          setFloor((current) => upsertTable(current, table));
        }}
        onGone={async () => {
          setRegeneratingId(null);
          await refresh();
        }}
      />
      <DeleteTableDialog
        table={findTable(deletingTableId)}
        restaurantId={restaurant.id}
        onClose={() => {
          setDeletingTableId(null);
        }}
        onDeleted={() => {
          setDeletingTableId(null);
          void refresh();
        }}
        onStale={refresh}
      />
      <PrintDialog
        open={printing}
        floor={floor}
        restaurant={restaurant}
        dinerPublicUrl={dinerPublicUrl}
        onClose={() => {
          setPrinting(false);
        }}
      />
    </div>
  );
}

function AreaSection({
  section,
  name,
  dinerPublicUrl,
  onAddTable,
  onRenameArea,
  onDeleteArea,
  onEditTable,
  onRegenerate,
  onDownload,
  onDeleteTable,
}: {
  section: FloorSection;
  name: string;
  dinerPublicUrl: string;
  onAddTable: (areaId: string | null) => void;
  onRenameArea: (id: string) => void;
  onDeleteArea: (id: string) => void;
  onEditTable: (id: string) => void;
  onRegenerate: (id: string) => void;
  onDownload: (table: DiningTable) => void;
  onDeleteTable: (id: string) => void;
}) {
  const t = useTranslations('tables');
  const { area, tables } = section;
  const headingId = `area-${area?.id ?? 'none'}`;
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-sheet border border-border bg-card p-4 sm:p-6"
    >
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 id={headingId} className="truncate text-dish font-semibold">
            {name}
          </h2>
          <span className="text-caption text-muted">
            {t('tableCount', { count: tables.length })}
          </span>
        </div>
        {area ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('areaActions', { name })}
              >
                <MoreVertical aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => {
                  onRenameArea(area.id);
                }}
              >
                {t('renameArea')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-danger-text"
                onSelect={() => {
                  onDeleteArea(area.id);
                }}
              >
                {t('deleteArea')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {tables.length === 0 ? (
        <p className="text-small text-muted">{t('emptyArea')}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {tables.map((table) => (
            <TableCard
              key={table.id}
              table={table}
              dinerPublicUrl={dinerPublicUrl}
              onEdit={() => {
                onEditTable(table.id);
              }}
              onRegenerate={() => {
                onRegenerate(table.id);
              }}
              onDownload={() => {
                onDownload(table);
              }}
              onDelete={() => {
                onDeleteTable(table.id);
              }}
            />
          ))}
        </ul>
      )}
      {area ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() => {
            onAddTable(area.id);
          }}
        >
          <Plus aria-hidden="true" />
          {t('addTableTo', { name })}
        </Button>
      ) : null}
    </section>
  );
}

function TableCard({
  table,
  dinerPublicUrl,
  onEdit,
  onRegenerate,
  onDownload,
  onDelete,
}: {
  table: DiningTable;
  dinerPublicUrl: string;
  onEdit: () => void;
  onRegenerate: () => void;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('tables');
  const name = t('tableName', { label: table.label });
  return (
    <li
      data-testid="table-card"
      className={
        'flex min-w-0 flex-col items-center gap-2 rounded-input border border-line p-2 text-center'
      }
    >
      <div className="flex w-full items-start gap-1">
        <button
          type="button"
          onClick={onEdit}
          aria-label={t('edit', { name })}
          className="min-h-11 min-w-0 flex-1 truncate rounded-button px-1 text-start font-semibold hover:underline"
        >
          {table.label}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" aria-label={t('actions', { name })}>
              <MoreVertical aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>{t('editItem')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={onDownload}>{t('downloadSvg')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={onRegenerate}>{t('regenerateItem')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-danger-text" onSelect={onDelete}>
              {t('delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <QrCode
        value={tableUrl(dinerPublicUrl, table.qrToken)}
        label={t('qrLabel', { name })}
        className={table.isActive ? 'size-24' : 'size-24 opacity-40'}
      />
      <div className="flex flex-wrap justify-center gap-x-2 text-caption text-muted">
        {table.seats === null ? null : <span>{t('seats', { count: table.seats })}</span>}
        {table.isActive ? null : <span className="font-semibold">{t('off')}</span>}
        {table.hasLiveSession ? <span className="font-semibold">{t('inUse')}</span> : null}
      </div>
    </li>
  );
}
