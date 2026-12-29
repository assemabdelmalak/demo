import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CSV_CHARS_PER_PART, CSV_ROWS_PER_PART, csvParts, csvRows, decodeCsv } from './csv.js';

const dishes = (count: number) =>
  Array.from({ length: count }, (_, index) => `Dish ${String(index + 1)},4.50`).join('\n');

describe('decodeCsv (ADR-076)', () => {
  it('reads UTF-8, with or without its mark', () => {
    const bytes = new TextEncoder().encode('حمص,4.50');
    expect(decodeCsv(bytes)).toBe('حمص,4.50');
    expect(decodeCsv(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]))).toBe('حمص,4.50');
  });

  it("reads older Arabic Excel's code page, French letters included", () => {
    // "حمص,café" in Windows-1256.
    const bytes = new Uint8Array([0xcd, 0xe3, 0xd5, 0x2c, 0x63, 0x61, 0x66, 0xe9]);
    expect(decodeCsv(bytes)).toBe('حمص,café');
  });
});

describe('csvRows', () => {
  it('reads quotes, line breaks inside them, and every line ending', () => {
    expect(csvRows('name,price\r\n"Kibbeh, ""nayyeh""\nraw",9\rHummus , 4 \n\n,,\n')).toEqual([
      ['name', 'price'],
      ['Kibbeh, "nayyeh"\nraw', '9'],
      ['Hummus', '4'],
    ]);
  });

  it('finds the separator of French Excel and of a tab file', () => {
    expect(csvRows('Plat;Prix\nSoupe, du jour;4,50')).toEqual([
      ['Plat', 'Prix'],
      ['Soupe, du jour', '4,50'],
    ]);
    expect(csvRows('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('a file made to be slow (security review of Phase 6)', () => {
  it('reads quotes inside a cell in one pass, and as before', () => {
    expect(csvRows('5" pizza,"9"\n  "Soup",4\n" "x" ",1')).toEqual([
      ['5" pizza', '9'],
      ['Soup', '4'],
      ['x" "', '1'],
    ]);
    const started = performance.now();
    const text = `x${'"'.repeat(300_000)}`;
    expect(csvRows(text)).toEqual([[text]]);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe('csvParts', () => {
  it('cuts a file into parts of 100 rows and repeats its header', () => {
    const parts = csvParts(`Name,Price\n${dishes(250)}`);
    expect(parts?.map((part) => part.trimEnd().split('\n').length - 1)).toEqual([
      CSV_ROWS_PER_PART,
      CSV_ROWS_PER_PART,
      50,
    ]);
    for (const part of parts ?? []) expect(part.startsWith('Name,Price\n')).toBe(true);
    expect(parts?.[2]).toContain('Dish 250,4.50\n');
  });

  it('keeps the first dish as a dish when there is no header, in either digits', () => {
    for (const price of ['4.50', '$4.50', '450,000 LL', '٤٥٠٬٠٠٠ ل.ل']) {
      const parts = csvParts(`Hummus;${price}\n${'Fattoush;5\n'.repeat(150)}`);
      expect(parts).toHaveLength(2);
      expect(parts?.[0]).toContain('Hummus');
      expect(parts?.[1]).not.toContain('Hummus');
    }
  });

  it('cuts long rows sooner, and gives up on one that no part can hold', () => {
    const long = 'x'.repeat(CSV_CHARS_PER_PART / 4);
    const parts = csvParts(`Name,Text\n${`Dish,${long}\n`.repeat(8)}`);
    expect(parts?.length).toBeGreaterThan(1);
    for (const part of parts ?? []) expect(part.length).toBeLessThanOrEqual(CSV_CHARS_PER_PART);
    expect(csvParts(`Name,Text\nDish,${'x'.repeat(CSV_CHARS_PER_PART)}`)).toBeNull();
  });

  it('has nothing to read in an empty file or a header alone', () => {
    for (const text of ['', '\n\n', ',,,\n', 'Name,Price\n']) expect(csvParts(text)).toBeNull();
  });

  it('loses no row and changes none, whatever is in the cells', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.string({ maxLength: 60 }), fc.string({ maxLength: 60 })), {
          minLength: 1,
          maxLength: 260,
        }),
        (cells) => {
          const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
          const text = cells.map((row) => row.map(quote).join(',')).join('\n');
          const expected = cells
            .map((row) => row.map((value) => value.trim()))
            .filter((row) => row.some((value) => value !== ''));
          const rows = csvRows(`"Name","Price"\n${text}`).slice(1);
          expect(rows).toEqual(expected);
          const parts = csvParts(`"Name","Price"\n${text}`) ?? [];
          expect(parts.flatMap((part) => csvRows(part).slice(1))).toEqual(expected);
        },
      ),
      { numRuns: 200 },
    );
  });
});
