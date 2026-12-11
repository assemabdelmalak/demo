'use client';

import { Download } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { type QrPdfLayout, shortTableUrl, TENT_TEXT, tableUrl } from '@radd/shared';
import {
  Alert,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Label,
  useToast,
} from '@radd/ui';

import { type TablesRestaurant } from './area-dialogs';
import { saveBlob, useQrPdf } from './use-tables-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { QrCode } from '@/components/auth/qr-code';
import { ChoiceField } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure } from '@/lib/auth-errors';
import { localizedName } from '@/lib/menu-categories';
import {
  defaultPrintSelection,
  type DiningFloor,
  type DiningTable,
  floorSections,
  MAX_TABLES_PER_PRINT,
  PRINT_LAYOUTS,
  printedTables,
  printFileName,
  printPages,
  printQuery,
  tentNames,
  togglePrinted,
} from '@/lib/tables';

export interface PrintRestaurant extends TablesRestaurant {
  name: Partial<Record<string, string>>;
  hasLogo: boolean;
}

/**
 * Prints table tents (P2-T10.b, ADR-043): the layout (one A6 tent per page, or four on A4 to
 * cut), which tables, and a preview of the first page drawn here from the same words the PDF
 * prints. The PDF itself comes from the API and is saved as a file. The form mounts fresh each
 * time the dialog opens, with every active table ticked.
 */
export function PrintDialog({
  open,
  floor,
  restaurant,
  dinerPublicUrl,
  onClose,
}: {
  open: boolean;
  floor: DiningFloor;
  restaurant: PrintRestaurant;
  dinerPublicUrl: string;
  onClose: () => void;
}) {
  const t = useTranslations('tables.print');
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {open ? (
          <PrintBody
            floor={floor}
            restaurant={restaurant}
            dinerPublicUrl={dinerPublicUrl}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PrintBody({
  floor,
  restaurant,
  dinerPublicUrl,
  onClose,
}: {
  floor: DiningFloor;
  restaurant: PrintRestaurant;
  dinerPublicUrl: string;
  onClose: () => void;
}) {
  const t = useTranslations('tables.print');
  const locale = useLocale();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const download = useQrPdf(restaurant.id);
  const listId = useId();
  const [layout, setLayout] = useState<QrPdfLayout>('a6');
  const [selected, setSelected] = useState(() => defaultPrintSelection(floor));
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [missing, setMissing] = useState(false);
  const chosen = printedTables(floor, selected);
  const tooMany = chosen.length > MAX_TABLES_PER_PRINT;
  const sections = floorSections(floor);
  const areaName = (section: (typeof sections)[number]) =>
    section.area ? localizedName(section.area.name, locale, restaurant.defaultLocale) : t('noArea');

  const save = async () => {
    if (pending) return;
    const query = printQuery(floor, selected, layout);
    if (!query) {
      setMissing(chosen.length === 0);
      return;
    }
    setPending(true);
    setFailure(null);
    const result = await download(query);
    setPending(false);
    if (result.ok) {
      saveBlob(result.data, printFileName(layout));
      toast({ title: t('downloaded'), tone: 'success' });
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <>
      <DialogTitle>{t('title')}</DialogTitle>
      <DialogDescription>{t('hint')}</DialogDescription>
      <ChoiceField
        label={t('layout')}
        value={layout}
        options={PRINT_LAYOUTS.map((value) => ({ value, label: t(`layouts.${value}`) }))}
        vertical
        onValueChange={setLayout}
        hint={t(`layoutHints.${layout}`)}
      />

      <fieldset className="flex flex-col gap-2" aria-describedby={`${listId}-count`}>
        <legend className="text-small font-semibold">{t('tables')}</legend>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setSelected(floor.tables.map((table) => table.id));
              setMissing(false);
            }}
          >
            {t('selectAll')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setSelected([]);
            }}
          >
            {t('selectNone')}
          </Button>
        </div>
        <div className="flex max-h-56 flex-col gap-3 overflow-y-auto rounded-input border border-line p-3">
          {sections.map((section) => (
            <div key={section.area?.id ?? 'none'} className="flex flex-col gap-1">
              <p className="text-caption font-semibold text-muted">{areaName(section)}</p>
              {section.tables.length === 0 ? (
                <p className="text-caption text-muted">{t('emptyArea')}</p>
              ) : (
                <ul className="flex flex-col">
                  {section.tables.map((table) => (
                    <PrintRow
                      key={table.id}
                      table={table}
                      checked={selected.includes(table.id)}
                      onToggle={() => {
                        setSelected((current) => togglePrinted(current, table.id));
                        setMissing(false);
                      }}
                    />
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
        <p id={`${listId}-count`} className="text-caption text-muted" aria-live="polite">
          {t('summary', { count: chosen.length, pages: printPages(chosen.length, layout) })}
        </p>
      </fieldset>

      {missing ? <Alert tone="danger">{t('nothingChosen')}</Alert> : null}
      {tooMany ? <Alert tone="danger">{t('tooMany', { max: MAX_TABLES_PER_PRINT })}</Alert> : null}

      <div className="flex flex-col gap-2">
        <p className="text-small font-semibold">{t('preview')}</p>
        {chosen.length === 0 ? (
          <p className="text-caption text-muted">{t('previewEmpty')}</p>
        ) : (
          <PagePreview
            layout={layout}
            tables={chosen.slice(0, layout === 'a6' ? 1 : 4)}
            restaurantName={restaurant.name}
            dinerPublicUrl={dinerPublicUrl}
            label={t('previewLabel', { label: chosen[0]?.label ?? '' })}
          />
        )}
        <p className="text-caption text-muted">
          {restaurant.hasLogo ? t('logoNote') : t('noLogoNote')}
        </p>
      </div>

      <FailureAlert failure={failure} />
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('close')}
        </Button>
        <Button type="button" aria-disabled={pending || tooMany} onClick={() => void save()}>
          <Download aria-hidden="true" />
          {pending ? t('preparing') : t('download')}
        </Button>
      </DialogFooter>
    </>
  );
}

function PrintRow({
  table,
  checked,
  onToggle,
}: {
  table: DiningTable;
  checked: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('tables.print');
  const id = useId();
  return (
    <li className="flex min-h-11 items-center gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={onToggle} />
      <Label htmlFor={id} className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <span className="truncate">{table.label}</span>
        {table.isActive ? null : <span className="text-caption text-muted">{t('off')}</span>}
      </Label>
    </li>
  );
}

/**
 * The first printed page, drawn to scale: A6 is 105 × 148 mm, A4 is 210 × 297 mm. Paper is
 * white whatever the console's theme, and the code is never mirrored in RTL (UX §5).
 */
function PagePreview({
  layout,
  tables,
  restaurantName,
  dinerPublicUrl,
  label,
}: {
  layout: QrPdfLayout;
  tables: readonly DiningTable[];
  restaurantName: Partial<Record<string, string>>;
  dinerPublicUrl: string;
  label: string;
}) {
  const names = tentNames(restaurantName);
  return (
    <div
      role="img"
      aria-label={label}
      dir="ltr"
      data-testid="print-preview"
      className={cn(
        'self-center border border-line bg-white text-black shadow-sm',
        layout === 'a6' ? 'aspect-[105/148] w-48' : 'grid aspect-[210/297] w-64 grid-cols-2',
      )}
    >
      {tables.map((table) => (
        <Tent
          key={table.id}
          table={table}
          names={names}
          dinerPublicUrl={dinerPublicUrl}
          small={layout === 'a4x4'}
        />
      ))}
    </div>
  );
}

function Tent({
  table,
  names,
  dinerPublicUrl,
  small,
}: {
  table: DiningTable;
  names: readonly string[];
  dinerPublicUrl: string;
  small: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex h-full flex-col items-center justify-between overflow-hidden text-center',
        small ? 'border border-dashed border-black/40 p-1 text-[5px]' : 'p-3 text-[8px]',
      )}
    >
      <div className="flex w-full flex-col items-center">
        {names.map((name) => (
          <span key={name} dir="auto" className="w-full truncate font-semibold">
            {name}
          </span>
        ))}
        <span lang="ar" className="text-black/70">
          {TENT_TEXT.caption}
        </span>
        <span
          dir="auto"
          className={cn('w-full truncate font-semibold', small ? 'text-[10px]' : 'text-xl')}
        >
          {table.label}
        </span>
      </div>
      <div className="flex flex-col items-center">
        <QrCode
          value={tableUrl(dinerPublicUrl, table.qrToken)}
          label={table.label}
          className={small ? 'size-12' : 'size-24'}
        />
        <span className="break-all">{shortTableUrl(dinerPublicUrl, table.qrToken)}</span>
      </div>
      <div className="flex flex-col items-center">
        <span lang="ar" dir="rtl" className="font-semibold">
          {TENT_TEXT.scanAr}
        </span>
        <span lang="en">{TENT_TEXT.scanEn}</span>
        <span className="text-black/60">{TENT_TEXT.poweredBy}</span>
      </div>
    </div>
  );
}
