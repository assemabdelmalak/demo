import { type FileProblem, pictureProblem, type Turn, turnedSize } from './import-pages';

/** Drawing pictures of menu pages in the browser (P6-T03.a). Needs a DOM: tested in the browser tests. */

const JPEG = 'image/jpeg';
/** Small print must survive: the worker saves once more after this. */
const JPEG_QUALITY = 0.92;
/** Twice the size it is shown at, for sharp screens. */
const THUMB_EDGE = 192;

export class UnreadablePicture extends Error {}

function canvasOf({ width, height }: { width: number; height: number }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawing(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new UnreadablePicture('no canvas');
  context.imageSmoothingQuality = 'high';
  // Behind a transparent PNG, as the worker does.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return context;
}

/** The canvas as a JPEG. Its memory is given back at once: Safari keeps it for a long time. */
export async function canvasJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, JPEG, JPEG_QUALITY);
  });
  releaseCanvas(canvas);
  if (!blob) throw new UnreadablePicture('no picture drawn');
  return blob;
}

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Opens a picture file for as long as `read` runs. An `<img>`, since every browser turns those upright by
 * the camera's note, in their size and when drawn.
 */
async function withPicture<T>(
  file: Blob,
  read: (image: HTMLImageElement) => Promise<T>,
): Promise<T> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch (error) {
      throw new UnreadablePicture('not a picture', { cause: error });
    }
    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      throw new UnreadablePicture('an empty picture');
    }
    return await read(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A small copy as an object URL, for whoever shows it to release. Full photos would fill a phone's memory. */
export async function thumbnail(
  source: HTMLImageElement | HTMLCanvasElement,
  size: { width: number; height: number },
): Promise<string> {
  const scale = Math.min(1, THUMB_EDGE / Math.max(size.width, size.height));
  const canvas = canvasOf({
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  });
  drawing(canvas).drawImage(source, 0, 0, canvas.width, canvas.height);
  return URL.createObjectURL(await canvasJpeg(canvas));
}

/** A photo's upright size, and a small copy when the photo can be used. Throws `UnreadablePicture`. */
export function readPicture(
  file: Blob,
): Promise<{ problem: FileProblem; thumb: null } | { problem: null; thumb: string }> {
  return withPicture(file, async (image) => {
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    const problem = pictureProblem(size);
    return problem ? { problem, thumb: null } : { problem, thumb: await thumbnail(image, size) };
  });
}

/** The photo turned to the right by `turn` degrees, as a JPEG. */
export function turnedPicture(file: Blob, turn: Exclude<Turn, 0>): Promise<Blob> {
  return withPicture(file, (image) => {
    const { drawn, canvas: size } = turnedSize(image.naturalWidth, image.naturalHeight, turn);
    const canvas = canvasOf(size);
    const context = drawing(canvas);
    context.translate(size.width / 2, size.height / 2);
    context.rotate((turn * Math.PI) / 180);
    context.drawImage(image, -drawn.width / 2, -drawn.height / 2, drawn.width, drawn.height);
    return canvasJpeg(canvas);
  });
}
