import { pdfPageScale } from './import-pages';
import { canvasJpeg, releaseCanvas, thumbnail } from './page-picture';
import { stopped } from './uploads';

/**
 * A PDF's pages as pictures, drawn in the owner's own browser with Mozilla's PDF.js (P6-T03.a, ADR-076):
 * no PDF is ever opened on our server. The library is fetched only when somebody chooses a PDF. The older
 * ("legacy") build, for phones that are a few years old.
 */
const loadPdfJs = () => import('pdfjs-dist/legacy/build/pdf.mjs');

export type PdfFailure = 'locked' | 'unreadable';

/** What PDF.js throws for a file that cannot be opened. */
export function pdfFailure(error: unknown): PdfFailure {
  return error instanceof Error && error.name === 'PasswordException' ? 'locked' : 'unreadable';
}

/**
 * Where `scripts/pdfjs-assets.mjs` puts what PDF.js fetches while it works: its worker, the fonts a PDF
 * may leave out, and the decoders of scanned pages. The version is in the path, so that a new release
 * never meets an old file of a browser's cache.
 */
export function pdfAssets(version: string) {
  const base = `/pdfjs/${version}/`;
  return {
    workerSrc: `${base}pdf.worker.min.mjs`,
    cMapUrl: `${base}cmaps/`,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  };
}

export interface PdfPage {
  number: number;
  picture: Blob;
  thumb: string;
}

export type PdfResult =
  | { ok: false; failure: PdfFailure }
  /** `total` pages in the file; `failed` could not be drawn. */
  | { ok: true; total: number; failed: number[] };

/** Draws the first `limit` pages, one after another, and hands each on as soon as it is there. */
export async function drawPdf(
  file: Blob,
  {
    limit,
    signal,
    onOpen,
    onPage,
  }: {
    limit: number;
    signal: AbortSignal;
    onOpen: (pages: number) => void;
    onPage: (page: PdfPage) => void;
  },
): Promise<PdfResult> {
  const { getDocument, GlobalWorkerOptions, version, VerbosityLevel } = await loadPdfJs();
  const { workerSrc, ...assets } = pdfAssets(version);
  GlobalWorkerOptions.workerSrc = workerSrc;
  const task = getDocument({
    ...assets,
    data: new Uint8Array(await file.arrayBuffer()),
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const document = await task.promise;
    const count = Math.min(document.numPages, limit);
    onOpen(count);
    const failed: number[] = [];
    for (let number = 1; number <= count && !stopped(signal); number += 1) {
      const canvas = window.document.createElement('canvas');
      try {
        const page = await document.getPage(number);
        const plain = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: pdfPageScale(plain.width, plain.height) });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport }).promise;
        page.cleanup();
        const thumb = await thumbnail(canvas, canvas);
        const picture = await canvasJpeg(canvas);
        if (stopped(signal)) URL.revokeObjectURL(thumb);
        else onPage({ number, picture, thumb });
      } catch {
        releaseCanvas(canvas);
        failed.push(number);
      }
    }
    return { ok: true, total: document.numPages, failed };
  } catch (error) {
    return { ok: false, failure: pdfFailure(error) };
  } finally {
    await task.destroy();
  }
}
