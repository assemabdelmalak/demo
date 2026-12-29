/**
 * A CSV menu cut into parts for the import (ADR-076): each part is a page of its own, read by the
 * model as text. The worker counts the parts when the file arrives and cuts the same file again
 * when it reads one, so both must come from here. The text is only ever text: nothing in a cell
 * is run as a formula.
 */

/** Rows of a part, its repeated header not counted. */
export const CSV_ROWS_PER_PART = 100;

/** Characters of a part, its header included, so that no part costs more to read than a page. */
export const CSV_CHARS_PER_PART = 20_000;

const DELIMITERS = [',', ';', '\t'] as const;

/**
 * The file's text: UTF-8, or else Windows-1256, the code page of older Arabic Excel, which also
 * has the French letters. Every byte means something there, so this never fails.
 */
export function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1256').decode(bytes);
  }
}

/** The separator that the first line uses most: Excel with French settings writes `;`. */
function delimiterOf(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((delimiter) => [delimiter, 0]));
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && counts.has(char)) counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  let best: string = DELIMITERS[0];
  for (const [delimiter, count] of counts) if (count > (counts.get(best) ?? 0)) best = delimiter;
  return best;
}

/** The rows with something in them, cells trimmed (RFC 4180, with any of the three separators). */
export function csvRows(text: string): string[][] {
  const delimiter = delimiterOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  // Counted while reading: looking at the whole cell again at each quote would take hours for one file.
  let printed = 0;
  const add = (char: string) => {
    cell += char;
    if (char.trim() !== '') printed += 1;
  };
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
    printed = 0;
  };
  const endRow = () => {
    endCell();
    if (row.some((value) => value !== '')) rows.push(row);
    row = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char !== '"') add(char);
      else if (text.charAt(index + 1) === '"') {
        add('"');
        index += 1;
      } else quoted = false;
    } else if (char === '"' && printed === 0) {
      cell = '';
      quoted = true;
    } else if (char === delimiter) endCell();
    else if (char === '\n' || char === '\r') endRow();
    else add(char);
  }
  endRow();
  return rows;
}

const cellText = (value: string) =>
  /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/** A cell that is a price or another number: a first row with one is a dish, not a header. */
const isNumber = (value: string) => /^\D{0,5}[\d٠-٩][\d٠-٩.,٬٫\s]*\D{0,5}$/u.test(value);

/**
 * The parts of a CSV menu as comma-separated text, each with the file's header line on top; `null`
 * when there is nothing to read, or a single row is longer than a part may be.
 */
export function csvParts(text: string): string[] | null {
  const rows = csvRows(text);
  const first = rows[0];
  if (!first) return null;
  const hasHeader = !first.some(isNumber);
  const header = hasHeader ? `${first.map(cellText).join(',')}\n` : '';
  const lines = rows.slice(hasHeader ? 1 : 0).map((row) => `${row.map(cellText).join(',')}\n`);
  if (lines.length === 0) return null;

  const parts: string[] = [];
  let part = header;
  let count = 0;
  for (const line of lines) {
    if (header.length + line.length > CSV_CHARS_PER_PART) return null;
    if (count === CSV_ROWS_PER_PART || part.length + line.length > CSV_CHARS_PER_PART) {
      parts.push(part);
      part = header;
      count = 0;
    }
    part += line;
    count += 1;
  }
  parts.push(part);
  return parts;
}
