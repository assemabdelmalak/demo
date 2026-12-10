import { type FieldValues, type ResolverOptions } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

import {
  areaInput,
  areaResolver,
  areaToForm,
  defaultPrintSelection,
  type DiningArea,
  type DiningFloor,
  type DiningTable,
  floorSections,
  MAX_TABLES_PER_PRINT,
  printedTables,
  printFileName,
  printPages,
  printQuery,
  qrSvgFileName,
  tableInput,
  tablePatch,
  tableResolver,
  tableToForm,
  tentNames,
  togglePrinted,
  upsertTable,
} from './tables';

const AREA_IN = '0199f2a4-5b6c-7d8e-9f01-000000000001';
const AREA_OUT = '0199f2a4-5b6c-7d8e-9f01-000000000002';

function area(id: string, en: string, tableCount: number, position: number): DiningArea {
  return { id, name: { en }, position, tableCount };
}

function table(n: number, overrides: Partial<DiningTable> = {}): DiningTable {
  return {
    id: `0199f2a4-5b6c-7d8e-9f01-1000000000${String(n).padStart(2, '0')}`,
    areaId: AREA_IN,
    label: String(n),
    seats: 4,
    qrToken: 'abcdefghijk1',
    isActive: true,
    position: n,
    hasLiveSession: false,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

const floor: DiningFloor = {
  areas: [area(AREA_IN, 'Indoor', 2, 0), area(AREA_OUT, 'Terrace', 0, 1)],
  tables: [
    table(1),
    table(2, { isActive: false }),
    table(3, { areaId: null, label: 'Bar 1', seats: null }),
  ],
};

function options<F extends FieldValues>(): ResolverOptions<F> {
  return { fields: {}, shouldUseNativeValidation: false };
}

/** The error types a resolver sets, by dotted path; the values it passes on when valid. */
async function resolve<F extends object>(
  resolver: (values: F, context: unknown, options: ResolverOptions<F>) => unknown,
  values: F,
): Promise<{ errors: Record<string, string>; values: unknown }> {
  const result = (await resolver(values, undefined, options<F>())) as {
    errors: Record<string, unknown>;
    values: unknown;
  };
  const found: Record<string, string> = {};
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== 'object') return;
    const { type } = node as { type?: unknown };
    if (typeof type === 'string') found[path] = type;
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'ref' && key !== 'type' && key !== 'message') {
        walk(child, path ? `${path}.${key}` : key);
      }
    }
  };
  walk(result.errors, '');
  return { errors: found, values: result.values };
}

describe('the floor', () => {
  it('lists every area in order, empty ones too, then the tables with no area', () => {
    const sections = floorSections(floor);
    expect(sections.map((section) => section.area?.id ?? null)).toEqual([AREA_IN, AREA_OUT, null]);
    expect(sections[0]?.tables.map((each) => each.label)).toEqual(['1', '2']);
    expect(sections[1]?.tables).toEqual([]);
    expect(sections[2]?.tables.map((each) => each.label)).toEqual(['Bar 1']);
  });

  it('shows no "No area" group when every table has an area', () => {
    const sections = floorSections({ ...floor, tables: [table(1)] });
    expect(sections.some((section) => section.area === null)).toBe(false);
  });

  it('puts a table whose area went away with the tables without one', () => {
    const lost = table(4, { areaId: '0199f2a4-5b6c-7d8e-9f01-000000000099' });
    const sections = floorSections({ ...floor, tables: [lost] });
    expect(sections.at(-1)).toEqual({ area: null, tables: [lost] });
  });

  it('replaces a saved table in place and adds a new one at the end', () => {
    const renamed = { ...table(1), label: '1A' };
    expect(upsertTable(floor, renamed).tables.map((each) => each.label)).toEqual([
      '1A',
      '2',
      'Bar 1',
    ]);
    expect(upsertTable(floor, table(9)).tables.map((each) => each.label)).toEqual([
      '1',
      '2',
      'Bar 1',
      '9',
    ]);
  });
});

describe('the area form', () => {
  it('sends the names typed, empty languages left out, and asks for one in the default language when none is', async () => {
    const form = areaToForm(floor.areas[0] ?? null);
    expect(form.name.en).toBe('Indoor');
    expect(areaInput({ name: { en: 'Terrace', ar: 'التراس', fr: '' } })).toEqual({
      name: { en: 'Terrace', ar: 'التراس' },
    });
    const empty = await resolve(areaResolver('ar'), areaToForm(null));
    expect(Object.keys(empty.errors)).toEqual(['name.ar']);
  });
});

describe('the table form', () => {
  it('starts a new table active, in the area it was added from', () => {
    expect(tableToForm(null, AREA_OUT)).toEqual({
      label: '',
      seats: '',
      areaId: AREA_OUT,
      isActive: true,
    });
    expect(tableToForm(table(3, { areaId: null, seats: null }))).toEqual({
      label: '3',
      seats: '',
      areaId: '',
      isActive: true,
    });
  });

  it('reads seats in Arabic-Indic digits, and leaves an empty box unset', () => {
    expect(tableInput({ label: '12', seats: '٦', areaId: '', isActive: true })).toEqual({
      label: '12',
      seats: 6,
      areaId: null,
      isActive: true,
    });
    expect(tableInput({ label: '12', seats: ' ', areaId: AREA_IN, isActive: false })).toEqual({
      label: '12',
      seats: null,
      areaId: AREA_IN,
      isActive: false,
    });
  });

  it('refuses what the API refuses: an empty or two-line label, and bad seats', async () => {
    const base = { label: 'T3', seats: '4', areaId: '', isActive: true };
    expect((await resolve(tableResolver, base)).errors).toEqual({});
    expect((await resolve(tableResolver, { ...base, label: '  ' })).errors).toEqual({
      label: 'too_small',
    });
    expect((await resolve(tableResolver, { ...base, label: 'T\n3' })).errors).toEqual({
      label: 'invalid_format',
    });
    expect((await resolve(tableResolver, { ...base, label: 'x'.repeat(21) })).errors).toEqual({
      label: 'too_big',
    });
    expect((await resolve(tableResolver, { ...base, seats: '4.5' })).errors).toEqual({
      seats: 'invalid_type',
    });
    expect((await resolve(tableResolver, { ...base, seats: '0' })).errors).toEqual({
      seats: 'too_small',
    });
    expect((await resolve(tableResolver, { ...base, seats: '100' })).errors).toEqual({
      seats: 'too_big',
    });
  });

  it('sends only what changed, so an untouched save sends nothing', () => {
    const current = table(1);
    expect(tablePatch(current, { label: '1', seats: 4, areaId: AREA_IN, isActive: true })).toEqual(
      {},
    );
    expect(
      tablePatch(current, { label: '1A', seats: null, areaId: null, isActive: false }),
    ).toEqual({ label: '1A', seats: null, areaId: null, isActive: false });
  });
});

describe('printing', () => {
  it('starts with every active table ticked, as the API prints by default', () => {
    expect(defaultPrintSelection(floor)).toEqual([table(1).id, floor.tables[2]?.id]);
  });

  it('ticks and unticks a table', () => {
    const id = table(2).id;
    expect(togglePrinted([], id)).toEqual([id]);
    expect(togglePrinted([id], id)).toEqual([]);
  });

  it('prints the chosen tables in floor order, whatever order they were ticked in', () => {
    const ids = [floor.tables[2]?.id ?? '', table(1).id, 'gone'];
    expect(printedTables(floor, ids).map((each) => each.label)).toEqual(['1', 'Bar 1']);
    expect(printQuery(floor, ids, 'a4x4')).toEqual({
      layout: 'a4x4',
      tableIds: `${table(1).id},${floor.tables[2]?.id ?? ''}`,
    });
  });

  it('asks for nothing when no table, or too many, are chosen', () => {
    expect(printQuery(floor, [], 'a6')).toBeNull();
    const many: DiningFloor = {
      areas: [],
      tables: Array.from({ length: MAX_TABLES_PER_PRINT + 1 }, (_, index) =>
        table(index % 100, { id: `0199f2a4-5b6c-7d8e-9f01-${String(index).padStart(12, '0')}` }),
      ),
    };
    expect(printQuery(many, defaultPrintSelection(many), 'a6')).toBeNull();
  });

  it('counts the sheets: one per tent on A6, one per four on A4', () => {
    expect(printPages(0, 'a6')).toBe(0);
    expect(printPages(5, 'a6')).toBe(5);
    expect(printPages(4, 'a4x4')).toBe(1);
    expect(printPages(5, 'a4x4')).toBe(2);
  });

  it('names the files as the API does', () => {
    expect(printFileName('a4x4')).toBe('tables-qr-a4x4.pdf');
    expect(qrSvgFileName('Bar 2')).toBe('table-Bar-2.svg');
    expect(qrSvgFileName('بار')).toBe('table-qr.svg');
  });

  it("prints the restaurant's names Arabic first, at most two, no repeats", () => {
    expect(tentNames({ en: 'Beit Tayta', ar: 'بيت تيتا', fr: 'Maison' })).toEqual([
      'بيت تيتا',
      'Beit Tayta',
    ]);
    expect(tentNames({ en: 'Radd', ar: 'Radd' })).toEqual(['Radd']);
    expect(tentNames({ fr: '  ' })).toEqual([]);
  });
});
