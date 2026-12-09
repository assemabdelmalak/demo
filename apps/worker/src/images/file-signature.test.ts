import { describe, expect, it } from 'vitest';

import { matchesDeclaredType } from './file-signature';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(
    Buffer.concat(
      parts.map((part) =>
        typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part),
      ),
    ),
  );

const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF rest of the image');
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'IHDR rest');
const WEBP = bytes('RIFF', [0x10, 0, 0, 0], 'WEBPVP8 rest');
const PDF = bytes('%PDF-1.7\n%âãÏÓ\n1 0 obj');
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XLSX = bytes([0x50, 0x4b, 0x03, 0x04], '..[Content_Types].xml..PK..xl/workbook.xml..PK..');
const CSV = bytes('name,price\nFattoush,850\nمناقيش,400\n');

describe('matchesDeclaredType (ADR-040)', () => {
  it.each([
    ['image/jpeg', JPEG],
    ['image/png', PNG],
    ['image/webp', WEBP],
    ['application/pdf', PDF],
    [XLSX_MIME, XLSX],
    ['text/csv', CSV],
  ])('accepts a real %s', (mime, file) => {
    expect(matchesDeclaredType(mime, file)).toBe(true);
  });

  it.each([
    ['a PNG declared as JPEG', 'image/jpeg', PNG],
    ['a JPEG declared as PNG', 'image/png', JPEG],
    [
      'a WAV declared as WebP (RIFF without WEBP)',
      'image/webp',
      bytes('RIFF', [0, 0, 0, 0], 'WAVEfmt '),
    ],
    ['HTML declared as PNG', 'image/png', bytes('<html><script>alert(1)</script>')],
    ['SVG declared as JPEG', 'image/jpeg', bytes('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['a PDF that does not start with its header', 'application/pdf', bytes('junk%PDF-1.7')],
    ['an HTML page declared as PDF', 'application/pdf', bytes('<!DOCTYPE html>')],
    ['a plain ZIP declared as XLSX', XLSX_MIME, bytes([0x50, 0x4b, 0x03, 0x04], 'menu.txt')],
    [
      'a Word document declared as XLSX',
      XLSX_MIME,
      bytes([0x50, 0x4b, 0x03, 0x04], '[Content_Types].xml..word/document.xml'),
    ],
    [
      'a macro-enabled workbook renamed to XLSX',
      XLSX_MIME,
      bytes([0x50, 0x4b, 0x03, 0x04], '[Content_Types].xml..xl/workbook.xml..xl/vbaProject.bin'),
    ],
    ['binary data with a NUL declared as CSV', 'text/csv', bytes('name,price\n', [0], 'x')],
    ['a ZIP declared as CSV', 'text/csv', XLSX],
    ['a PDF declared as CSV', 'text/csv', PDF],
    ['a Windows program declared as CSV', 'text/csv', bytes('MZ\x90rest')],
    ['an old .xls declared as CSV', 'text/csv', bytes([0xd0, 0xcf, 0x11, 0xe0], 'rest')],
    ['an empty file', 'text/csv', bytes('')],
    ['a type that is not uploadable', 'image/gif', bytes('GIF89a')],
    ['too few bytes for the signature', 'image/png', bytes([0x89, 0x50])],
  ])('refuses %s', (_name, mime, file) => {
    expect(matchesDeclaredType(mime, file)).toBe(false);
  });

  it('reads a view into a larger buffer from its own offset', () => {
    const padded = new Uint8Array([0, 0, ...PNG]);
    expect(matchesDeclaredType('image/png', padded.subarray(2))).toBe(true);
    expect(matchesDeclaredType('image/png', padded)).toBe(false);
  });

  it('accepts CSV from older Excel in a Windows code page (no NUL bytes)', () => {
    // "Manakish" in Windows-1256; the importer deals with the encoding (P6).
    expect(
      matchesDeclaredType('text/csv', bytes('name\n', [0xe3, 0xe4, 0xc7, 0xde, 0xea, 0xd4])),
    ).toBe(true);
  });
});
