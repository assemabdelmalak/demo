import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { LOGO_PNG_EDGE, logoPng } from './logo-png';

const webp = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 90, b: 160, alpha: 0.5 } },
  })
    .webp()
    .toBuffer();

describe('logoPng (ADR-043)', () => {
  it('fits a large logo inside the edge as PNG, keeping transparency', async () => {
    const meta = await sharp(await logoPng(await webp(1280, 640))).metadata();
    expect(meta).toMatchObject({
      format: 'png',
      width: LOGO_PNG_EDGE,
      height: 300,
      hasAlpha: true,
    });
  });

  it('never enlarges a small logo', async () => {
    const meta = await sharp(await logoPng(await webp(320, 320))).metadata();
    expect(meta).toMatchObject({ format: 'png', width: 320, height: 320 });
  });

  it('refuses bytes that are not an image', async () => {
    await expect(logoPng(Buffer.from('not an image'))).rejects.toThrow();
  });
});
