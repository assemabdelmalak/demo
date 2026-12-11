import { type components } from '@radd/api-client';
import {
  createDiningTableSchema,
  type CreateDiningTable,
  type DiningAreaInput,
  diningAreaInputSchema,
  type Locale,
  MAX_TABLES_PER_PRINT,
  type QrPdfLayout,
} from '@radd/shared';

import { inputResolver } from './form-resolver';
import { parseWholeNumber } from './numbers';
import { type LocalizedForm, localizedFromForm, localizedToForm } from './restaurant-settings';

/**
 * The tables page (P2-T10.b, ADR-043): what its forms hold and send, how the floor is grouped,
 * and the print dialog's choices. Pure, so the rules are unit-tested without a browser; the
 * shared schemas check what is sent exactly as the API will.
 */

export type DiningFloor = components['schemas']['DiningFloorDto'];
export type DiningArea = DiningFloor['areas'][number];
export type DiningTable = DiningFloor['tables'][number];

export { MAX_TABLES_PER_PRINT };

// ── The floor ───────────────────────────────────────────────────────────────────────────────

export interface FloorSection {
  /** Null for the tables that belong to no area. */
  area: DiningArea | null;
  tables: DiningTable[];
}

/**
 * The floor as the page shows it: every area in order, empty ones included (so a new area can
 * be filled), then the tables with no area, only when there are some. The API already orders
 * the tables by area, position and label.
 */
export function floorSections(floor: DiningFloor): FloorSection[] {
  const sections: FloorSection[] = floor.areas.map((area) => ({
    area,
    tables: floor.tables.filter((table) => table.areaId === area.id),
  }));
  const known = new Set(floor.areas.map((area) => area.id));
  const loose = floor.tables.filter((table) => table.areaId === null || !known.has(table.areaId));
  if (loose.length > 0) sections.push({ area: null, tables: loose });
  return sections;
}

/** The floor with one table added or replaced, keeping the API's order for the others. */
export function upsertTable(floor: DiningFloor, table: DiningTable): DiningFloor {
  const exists = floor.tables.some((candidate) => candidate.id === table.id);
  return {
    ...floor,
    tables: exists
      ? floor.tables.map((candidate) => (candidate.id === table.id ? table : candidate))
      : [...floor.tables, table],
  };
}

// ── Area form ───────────────────────────────────────────────────────────────────────────────

export interface AreaForm {
  name: LocalizedForm;
}

export function areaToForm(area: DiningArea | null): AreaForm {
  return { name: localizedToForm(area?.name ?? null) };
}

export function areaInput(form: AreaForm): unknown {
  return { name: localizedFromForm(form.name) ?? {} };
}

/** An area needs a name in at least one language; "none" is shown at the default one. */
export function areaResolver(defaultLocale: Locale) {
  return inputResolver<AreaForm, DiningAreaInput>(diningAreaInputSchema, areaInput, {
    mapPath: (path) => (path === 'name' ? `name.${defaultLocale}` : path),
  });
}

// ── Table form ──────────────────────────────────────────────────────────────────────────────

export interface TableForm {
  label: string;
  /** As typed, Arabic-Indic digits included; empty when the number of seats is not set. */
  seats: string;
  /** An area's ID, or empty for none. */
  areaId: string;
  isActive: boolean;
}

export function tableToForm(table: DiningTable | null, areaId: string | null = null): TableForm {
  return {
    label: table?.label ?? '',
    seats: table?.seats === null || table?.seats === undefined ? '' : String(table.seats),
    areaId: table ? (table.areaId ?? '') : (areaId ?? ''),
    isActive: table?.isActive ?? true,
  };
}

/** What the form sends. Seats that are not a whole number go as NaN, which the schema refuses. */
export function tableInput(form: TableForm): unknown {
  const seats = form.seats.trim();
  return {
    label: form.label,
    seats: seats === '' ? null : (parseWholeNumber(seats) ?? Number.NaN),
    areaId: form.areaId === '' ? null : form.areaId,
    isActive: form.isActive,
  };
}

export const tableResolver = inputResolver<TableForm, CreateDiningTable>(
  createDiningTableSchema,
  tableInput,
);

/**
 * Only what changed, so a save that changes nothing sends nothing, and switching a table off is
 * sent only when the owner did it (the API refuses that while a session is open).
 */
export function tablePatch(
  table: DiningTable,
  input: CreateDiningTable,
): Partial<CreateDiningTable> {
  const patch: Partial<CreateDiningTable> = {};
  if (input.label !== table.label) patch.label = input.label;
  if (input.seats !== table.seats) patch.seats = input.seats;
  if (input.areaId !== table.areaId) patch.areaId = input.areaId;
  if (input.isActive !== table.isActive) patch.isActive = input.isActive;
  return patch;
}

// ── Printing ────────────────────────────────────────────────────────────────────────────────

export const PRINT_LAYOUTS: readonly QrPdfLayout[] = ['a6', 'a4x4'];

/** The tables ticked when the print dialog opens: every active one, as the API's default does. */
export function defaultPrintSelection(floor: DiningFloor): string[] {
  return floor.tables.filter((table) => table.isActive).map((table) => table.id);
}

/** A table ticked or unticked; the selection keeps no order of its own. */
export function togglePrinted(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((chosen) => chosen !== id) : [...selected, id];
}

/** The chosen tables in floor order, the order they print in. Deleted ones drop out. */
export function printedTables(floor: DiningFloor, selected: readonly string[]): DiningTable[] {
  const chosen = new Set(selected);
  return floor.tables.filter((table) => chosen.has(table.id));
}

/** How many sheets of paper a print takes: one per tent, or one per four on A4. */
export function printPages(count: number, layout: QrPdfLayout): number {
  return layout === 'a6' ? count : Math.ceil(count / 4);
}

/** The PDF's query: always the chosen tables, so what prints is exactly what was ticked. */
export function printQuery(
  floor: DiningFloor,
  selected: readonly string[],
  layout: QrPdfLayout,
): { layout: QrPdfLayout; tableIds: string } | null {
  const tables = printedTables(floor, selected);
  if (tables.length === 0 || tables.length > MAX_TABLES_PER_PRINT) return null;
  return { layout, tableIds: tables.map((table) => table.id).join(',') };
}

/** The saved file's name, as the API's own header has it. */
export function printFileName(layout: QrPdfLayout): string {
  return `tables-qr-${layout}.pdf`;
}

/**
 * A file name for one table's code, made only of safe characters (as the API's header). A label
 * in Arabic keeps no Latin letters, so it becomes `table-qr.svg`.
 */
export function qrSvgFileName(label: string): string {
  const safe = label
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `table-${safe === '' ? 'qr' : safe}.svg`;
}

/** The restaurant's names on a tent, Arabic and English first, as the PDF prints them. */
export function tentNames(name: Partial<Record<string, string>>): string[] {
  const ordered = [name.ar, name.en, name.fr].filter(
    (value): value is string => value !== undefined && value.trim() !== '',
  );
  return [...new Set(ordered)].slice(0, 2);
}
