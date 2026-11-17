import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkLogo, fixLogo } from './logo-check.js';

/** A `w`×`h` canvas of `bg` with a solid dark-teal rectangle (the "mark") inset by `inset` px. */
async function logo(w: number, h: number, bg: { r: number; g: number; b: number; alpha: number }, inset: number): Promise<Buffer> {
  const mark = await sharp({ create: { width: w - inset * 2, height: h - inset * 2, channels: 4, background: { r: 48, g: 79, b: 80, alpha: 1 } } })
    .png()
    .toBuffer();
  return sharp({ create: { width: w, height: h, channels: 4, background: bg } })
    .composite([{ input: mark, left: inset, top: inset }])
    .png()
    .toBuffer();
}

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };
const png = (b: Buffer) => ({ mimeType: 'image/png', sizeBytes: b.length });
const status = (report: Awaited<ReturnType<typeof checkLogo>>, key: string) => report.checks.find((c) => c.key === key)?.status;

describe('checkLogo', () => {
  it('passes a well-made transparent logo', async () => {
    const b = await logo(600, 300, TRANSPARENT, 6);
    const r = await checkLogo(b, png(b));
    expect(r.canSave).toBe(true);
    expect(r.checks.every((c) => c.status === 'ok')).toBe(true);
    expect(r.fixes.removeBackground).toBe(false);
  });

  it('warns about a solid white background and offers to remove it', async () => {
    const b = await logo(600, 300, WHITE, 20);
    const r = await checkLogo(b, png(b));
    expect(status(r, 'background')).toBe('warn');
    expect(r.checks.find((c) => c.key === 'background')?.values['white']).toBe(true);
    expect(r.fixes.removeBackground).toBe(true);
    expect(r.canSave).toBe(true);
  });

  it('warns about a large empty margin and offers to trim it', async () => {
    const b = await logo(800, 400, TRANSPARENT, 120);
    const r = await checkLogo(b, png(b));
    expect(status(r, 'margin')).toBe('warn');
    expect(r.fixes.trim).toBe(true);
  });

  it('fails an image that is too small', async () => {
    const b = await logo(200, 100, TRANSPARENT, 4);
    const r = await checkLogo(b, png(b));
    expect(status(r, 'dimensions')).toBe('fail');
    expect(r.canSave).toBe(false);
  });

  it('fails a mark that is far wider than 4:1', async () => {
    const b = await logo(1200, 200, TRANSPARENT, 2);
    const r = await checkLogo(b, png(b));
    expect(status(r, 'ratio')).toBe('fail');
  });

  it('fails a file over 1 MB', async () => {
    const b = await logo(600, 300, TRANSPARENT, 6);
    const r = await checkLogo(b, { mimeType: 'image/png', sizeBytes: 2 * 1024 * 1024 });
    expect(status(r, 'size')).toBe('fail');
  });

  it('only warns for a JPEG (no transparency)', async () => {
    const b = await sharp(await logo(600, 300, WHITE, 10)).jpeg().toBuffer();
    const r = await checkLogo(b, { mimeType: 'image/jpeg', sizeBytes: b.length });
    expect(status(r, 'format')).toBe('warn');
  });
});

describe('fixLogo', () => {
  it('removes a white background and trims to the mark', async () => {
    const b = await logo(800, 400, WHITE, 100);
    const fixed = await fixLogo(b, { trim: true, removeBackground: true });
    const meta = await sharp(fixed).metadata();
    expect(meta.format).toBe('png');
    // The 600×200 mark plus a 3% pad on each axis.
    expect(meta.width).toBe(636);
    expect(meta.height).toBe(212);
    const r = await checkLogo(fixed, png(fixed));
    expect(status(r, 'background')).toBe('ok');
    expect(status(r, 'margin')).toBe('ok');
  });

  it('keeps a white shape inside the mark (flood fill from the edges only)', async () => {
    const inner = await sharp({ create: { width: 40, height: 40, channels: 4, background: WHITE } }).png().toBuffer();
    const b = await sharp(await logo(600, 300, WHITE, 40)).composite([{ input: inner, left: 280, top: 130 }]).png().toBuffer();
    const fixed = await fixLogo(b, { trim: false, removeBackground: true });
    const { data, info } = await sharp(fixed).raw().toBuffer({ resolveWithObject: true });
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
    expect(alphaAt(2, 2)).toBe(0); // the background, gone
    expect(alphaAt(300, 150)).toBe(255); // the white square inside the mark, kept
  });
});
