/**
 * What an uploaded file really is, from its bytes (ADR-040). The browser's declared type is only a
 * claim: the API checked it against the presign, and the worker checks it here against the
 * content before anything parses the file further.
 */

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, index) => bytes[offset + index] === byte);

const ascii = (text: string): number[] => Array.from(Buffer.from(text, 'latin1'));

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF = ascii('RIFF');
const WEBP = ascii('WEBP');
const PDF = ascii('%PDF-');
const ZIP = [0x50, 0x4b, 0x03, 0x04];

/** Signatures of binary formats that must never pass as a CSV file. */
const BINARY_SIGNATURES: readonly (readonly number[])[] = [
  JPEG,
  PNG,
  RIFF,
  PDF,
  ZIP,
  ascii('GIF8'),
  ascii('MZ'), // Windows executables
  [0x7f, ...ascii('ELF')],
  [0xd0, 0xcf, 0x11, 0xe0], // old Office files (.xls)
  [0x1f, 0x8b], // gzip
];

function contains(bytes: Uint8Array, text: string): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(text, 0, 'latin1');
}

/**
 * An XLSX workbook is a ZIP whose entry names are stored uncompressed, so the parts it must have
 * (and the macro part it must not) are found by name. A renamed `.docx`, `.zip` or `.xlsm` fails.
 */
function isXlsx(bytes: Uint8Array): boolean {
  return (
    startsWith(bytes, ZIP) &&
    contains(bytes, '[Content_Types].xml') &&
    contains(bytes, 'xl/workbook.xml') &&
    !contains(bytes, 'xl/vbaProject.bin')
  );
}

/**
 * Text, as far as bytes can tell: no NUL byte and no binary signature at the start. The encoding
 * (UTF-8, or a Windows code page from older Excel) is the importer's concern (P6).
 */
function isCsv(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.includes(0)) return false;
  return !BINARY_SIGNATURES.some((signature) => startsWith(bytes, signature));
}

const MATCHERS: Record<string, (bytes: Uint8Array) => boolean> = {
  'image/jpeg': (bytes) => startsWith(bytes, JPEG),
  'image/png': (bytes) => startsWith(bytes, PNG),
  'image/webp': (bytes) => startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8),
  'application/pdf': (bytes) => startsWith(bytes, PDF),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': isXlsx,
  'text/csv': isCsv,
};

/** Whether `bytes` are a file of the declared `mime`; an unknown type never matches. */
export function matchesDeclaredType(mime: string, bytes: Uint8Array): boolean {
  return MATCHERS[mime]?.(bytes) ?? false;
}
