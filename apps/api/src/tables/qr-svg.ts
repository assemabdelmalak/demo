import { encode } from 'uqr';

import { qrModulesPath } from '@radd/shared';

/** Modules of quiet zone around the code: the QR standard's minimum (ADR-043). */
export const QR_QUIET_ZONE = 4;

/**
 * The matrix of a table's code: error correction M (15 % of the code can be dirty or torn and it
 * still scans), with its quiet zone. Shared by the SVG and the printed tents, so both encode the
 * same thing the same way.
 */
export function qrMatrix(url: string): { data: boolean[][]; size: number } {
  const { data, size } = encode(url, { ecc: 'M', border: QR_QUIET_ZONE });
  return { data, size };
}

/**
 * A standalone SVG of the code: black on white whatever the page's colours (some camera apps do
 * not read inverted codes), one path, crisp at any print size. `pixelsPerModule` only sets the
 * default width and height; the viewBox lets it scale freely.
 */
export function qrSvg(url: string, pixelsPerModule = 10): string {
  const { data, size } = qrMatrix(url);
  const n = String(size);
  const px = String(size * pixelsPerModule);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" shape-rendering="crispEdges">` +
    `<rect width="${n}" height="${n}" fill="#fff"/>` +
    `<path d="${qrModulesPath(data)}" fill="#000"/>` +
    `</svg>`
  );
}
