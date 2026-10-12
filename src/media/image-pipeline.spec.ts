import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { MAX_INPUT_PIXELS, generateWebpVariants, sanitizeImageOriginal } from './image-pipeline.js';

const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 40, g: 90, b: 80 } } });

describe('image pipeline limits (AFRICA-PERF-1.1)', () => {
  it('caps input at 24 MP', () => {
    expect(MAX_INPUT_PIXELS).toBe(24_000_000);
  });

  it('refuses an image over the pixel budget with sharp’s pixel-limit error', async () => {
    // 5000 x 5000 = 25 MP. A flat PNG, so the file itself is small.
    const png = await solid(5000, 5000).png().toBuffer();
    await expect(sanitizeImageOriginal(png, 'png')).rejects.toThrow('Input image exceeds pixel limit');
    await expect(generateWebpVariants(png)).rejects.toThrow('Input image exceeds pixel limit');
  });

  it('stores an AVIF original as WebP, and its variants still build', async () => {
    const avif = await solid(640, 480).avif().toBuffer();
    const out = await sanitizeImageOriginal(avif, 'avif');
    expect(out.ext).toBe('webp');
    expect(out.mime).toBe('image/webp');
    expect((await sharp(out.buffer).metadata()).format).toBe('webp');
    const { width, height, variants } = await generateWebpVariants(out.buffer);
    expect([width, height]).toEqual([640, 480]);
    expect(variants.map((v) => v.label)).toEqual(['thumb', 'card', 'full']);
  });

  it('keeps the other formats as they are', async () => {
    const jpg = await sanitizeImageOriginal(await solid(32, 32).jpeg().toBuffer(), 'jpg');
    const png = await sanitizeImageOriginal(await solid(32, 32).png().toBuffer(), 'png');
    const webp = await sanitizeImageOriginal(await solid(32, 32).webp().toBuffer(), 'webp');
    expect([jpg.ext, png.ext, webp.ext]).toEqual(['jpg', 'png', 'webp']);
    expect([jpg.mime, png.mime, webp.mime]).toEqual(['image/jpeg', 'image/png', 'image/webp']);
  });
});
