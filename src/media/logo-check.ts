import sharp from 'sharp';

/**
 * Partner logo checks (library & partners redesign). A logo is shown on a
 * light plate in a fixed 3:2 box on the landing page, the partners page and
 * the profile, so these rules keep every logo the same visual size and
 * readable in both themes.
 *
 * Hard rules (status `fail`, the admin cannot save): file size, dimensions,
 * aspect ratio. Everything else is a `warn` with, where possible, a one-click
 * fix (`fixLogo`): a solid background can be removed, empty margins trimmed.
 */
export type LogoCheckKey = 'format' | 'size' | 'dimensions' | 'ratio' | 'background' | 'margin' | 'photo' | 'contrast';
export type LogoCheckStatus = 'ok' | 'warn' | 'fail';

export interface LogoCheck {
  key: LogoCheckKey;
  status: LogoCheckStatus;
  /** Measured value(s), for the admin's message: e.g. { width, height } or { percent }. */
  values: Record<string, number | string | boolean>;
}

export interface LogoReport {
  checks: LogoCheck[];
  /** False when any check failed: the logo must not be saved on a partner. */
  canSave: boolean;
  /** Which fixes would change something. */
  fixes: { trim: boolean; removeBackground: boolean };
}

export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MIN_LONG_SIDE = 400;
export const LOGO_MIN_SHORT_SIDE = 100;
/** width / height: from a tall stacked logo (1:2) to a wide wordmark (4:1). */
export const LOGO_MIN_RATIO = 0.5;
export const LOGO_MAX_RATIO = 4;
/** Share of the image's width or height that is empty margin around the mark before we warn. */
export const LOGO_MAX_MARGIN = 0.2;

/** How far (0–441, RGB distance) a pixel may be from the background colour and still count as background. */
const BG_TOLERANCE = 28;
/** Pixels at or below this alpha count as transparent. */
const ALPHA_EMPTY = 16;
/** Analysis runs on a copy no larger than this on its longest side. */
const ANALYSIS_SIDE = 400;
/** Distinct colours (4 bits per channel) in the mark above which it is probably a photo, not a logo. */
const PHOTO_COLOURS = 900;

interface Raw {
  data: Buffer;
  width: number;
  height: number;
}

async function rawRgba(input: Buffer, maxSide?: number): Promise<Raw> {
  let img = sharp(input, { failOn: 'none' }).rotate().ensureAlpha();
  if (maxSide) img = img.resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

const dist = (r: number, g: number, b: number, c: [number, number, number]) => Math.hypot(r - c[0], g - c[1], b - c[2]);

/**
 * The background colour, if the image has a solid one: the border pixels are
 * mostly opaque and mostly one colour (the median border colour, with at
 * least 85% of the border within tolerance of it).
 */
export function detectSolidBackground(raw: Raw): [number, number, number] | null {
  const { data, width, height } = raw;
  const border: number[] = [];
  for (let x = 0; x < width; x++) border.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) border.push(y * width, y * width + width - 1);
  const opaque = border.filter((i) => data[i * 4 + 3] > 240);
  if (opaque.length < border.length * 0.85) return null;
  const channel = (k: number) => {
    const v = opaque.map((i) => data[i * 4 + k]).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  const bg: [number, number, number] = [channel(0), channel(1), channel(2)];
  const close = opaque.filter((i) => dist(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], bg) <= BG_TOLERANCE).length;
  return close >= border.length * 0.85 ? bg : null;
}

/** Whether pixel `i` belongs to the mark (not transparent, not the background colour). */
function isContent(raw: Raw, i: number, bg: [number, number, number] | null): boolean {
  const o = i * 4;
  if (raw.data[o + 3] <= ALPHA_EMPTY) return false;
  return !bg || dist(raw.data[o], raw.data[o + 1], raw.data[o + 2], bg) > BG_TOLERANCE;
}

/** The mark's bounding box, or null for an empty image. */
export function contentBox(raw: Raw, bg: [number, number, number] | null): { left: number; top: number; width: number; height: number } | null {
  let minX = raw.width, minY = raw.height, maxX = -1, maxY = -1;
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      if (!isContent(raw, y * raw.width + x, bg)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export interface LogoFileInfo {
  mimeType: string;
  sizeBytes: number;
}

export async function checkLogo(input: Buffer, file: LogoFileInfo): Promise<LogoReport> {
  const meta = await sharp(input, { failOn: 'none' }).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const raw = await rawRgba(input, ANALYSIS_SIDE);
  const bg = detectSolidBackground(raw);
  const box = contentBox(raw, bg);

  const checks: LogoCheck[] = [];
  const transparentFormat = file.mimeType !== 'image/jpeg';
  checks.push({ key: 'format', status: transparentFormat ? 'ok' : 'warn', values: { mimeType: file.mimeType } });
  checks.push({ key: 'size', status: file.sizeBytes <= LOGO_MAX_BYTES ? 'ok' : 'fail', values: { bytes: file.sizeBytes, max: LOGO_MAX_BYTES } });

  const longSide = Math.max(width, height);
  const shortSide = Math.min(width, height);
  checks.push({
    key: 'dimensions',
    status: longSide >= LOGO_MIN_LONG_SIDE && shortSide >= LOGO_MIN_SHORT_SIDE ? 'ok' : 'fail',
    values: { width, height, minLong: LOGO_MIN_LONG_SIDE, minShort: LOGO_MIN_SHORT_SIDE },
  });

  // The ratio that matters is the mark's, not the file's: a wide logo saved
  // on a square canvas is fine once trimmed. Measured on the content box.
  const ratioOf = box ? box.width / box.height : height ? width / height : 0;
  checks.push({
    key: 'ratio',
    status: ratioOf >= LOGO_MIN_RATIO && ratioOf <= LOGO_MAX_RATIO ? 'ok' : 'fail',
    values: { ratio: Math.round(ratioOf * 100) / 100, min: LOGO_MIN_RATIO, max: LOGO_MAX_RATIO },
  });

  checks.push({
    key: 'background',
    status: bg ? 'warn' : 'ok',
    values: bg ? { color: `#${bg.map((c) => c.toString(16).padStart(2, '0')).join('')}`, white: bg.every((c) => c > 235) } : {},
  });

  // The emptier of the two axes: a wide mark centred in a square canvas has
  // little side margin but a lot above and below, which shrinks it just as much.
  const margin = box ? Math.max(1 - box.width / raw.width, 1 - box.height / raw.height) : 0;
  checks.push({ key: 'margin', status: margin > LOGO_MAX_MARGIN ? 'warn' : 'ok', values: { percent: Math.round(margin * 100) } });

  // Colour count and lightness of the mark itself.
  const colours = new Set<number>();
  let lum = 0;
  let n = 0;
  for (let i = 0; i < raw.width * raw.height; i++) {
    if (!isContent(raw, i, bg)) continue;
    const o = i * 4;
    colours.add(((raw.data[o] >> 4) << 8) | ((raw.data[o + 1] >> 4) << 4) | (raw.data[o + 2] >> 4));
    lum += 0.2126 * raw.data[o] + 0.7152 * raw.data[o + 1] + 0.0722 * raw.data[o + 2];
    n++;
  }
  checks.push({ key: 'photo', status: colours.size > PHOTO_COLOURS ? 'warn' : 'ok', values: { colours: colours.size } });
  // A white or very light mark on a transparent background vanishes on the
  // light logo plate. (With a solid background the mark is judged against it.)
  const meanLum = n ? lum / n / 255 : 0;
  checks.push({ key: 'contrast', status: !bg && meanLum > 0.88 ? 'warn' : 'ok', values: { lightness: Math.round(meanLum * 100) } });

  return {
    checks,
    canSave: !checks.some((c) => c.status === 'fail'),
    fixes: { trim: margin > 0.02, removeBackground: !!bg },
  };
}

export interface LogoFixOptions {
  trim: boolean;
  removeBackground: boolean;
}

/** Longest side of a fixed logo: plenty for a 3:2 plate at 2× density. */
const FIX_MAX_SIDE = 1600;

/**
 * Makes the fixed copy of a logo as a PNG: the solid background flood-filled
 * to transparent from the edges (so a white shape *inside* the mark stays),
 * then cut to the mark with a 3% padding on each axis.
 */
export async function fixLogo(input: Buffer, opts: LogoFixOptions): Promise<Buffer> {
  const raw = await rawRgba(input, FIX_MAX_SIDE);
  const bg = detectSolidBackground(raw);

  if (opts.removeBackground && bg) {
    const { data, width, height } = raw;
    const seen = new Uint8Array(width * height);
    const stack: number[] = [];
    const pushIfBg = (i: number) => {
      if (seen[i]) return;
      seen[i] = 1;
      const o = i * 4;
      if (data[o + 3] > ALPHA_EMPTY && dist(data[o], data[o + 1], data[o + 2], bg) > BG_TOLERANCE) return;
      stack.push(i);
    };
    for (let x = 0; x < width; x++) {
      pushIfBg(x);
      pushIfBg((height - 1) * width + x);
    }
    for (let y = 0; y < height; y++) {
      pushIfBg(y * width);
      pushIfBg(y * width + width - 1);
    }
    while (stack.length) {
      const i = stack.pop()!;
      data[i * 4 + 3] = 0;
      const x = i % width;
      const y = (i - x) / width;
      if (x > 0) pushIfBg(i - 1);
      if (x < width - 1) pushIfBg(i + 1);
      if (y > 0) pushIfBg(i - width);
      if (y < height - 1) pushIfBg(i + width);
    }
  }

  let out = sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } });
  if (opts.trim) {
    // After background removal the background is transparent, so the box is
    // found from alpha alone; otherwise the solid background still counts.
    const box = contentBox(raw, opts.removeBackground ? null : bg);
    if (box) {
      // 3% of each side, so the logo plate's own padding does the spacing.
      const padX = Math.round(box.width * 0.03);
      const padY = Math.round(box.height * 0.03);
      const left = Math.max(0, box.left - padX);
      const top = Math.max(0, box.top - padY);
      out = out.extract({
        left,
        top,
        width: Math.min(raw.width - left, box.width + padX * 2),
        height: Math.min(raw.height - top, box.height + padY * 2),
      });
    }
  }
  return out.png({ compressionLevel: 9 }).toBuffer();
}
