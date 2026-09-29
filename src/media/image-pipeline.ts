import sharp from 'sharp';

/**
 * Shared WebP variant generation (13-backend-build-plan.md P7 step 6).
 * Framework-agnostic so both the real upload endpoint (P7) and the P3 seed
 * generator (which downloads provider artwork and needs the same
 * thumb/card/full treatment for library-item covers) use one implementation.
 */

export type VariantLabel = 'thumb' | 'card' | 'full';

export interface ImageVariant {
  label: VariantLabel;
  width: number;
  buffer: Buffer;
}

export interface ImagePipelineResult {
  width: number;
  height: number;
  variants: ImageVariant[];
}

const VARIANT_SPECS: { label: VariantLabel; width: number }[] = [
  { label: 'thumb', width: 400 },
  { label: 'card', width: 800 },
  { label: 'full', width: 1600 },
];

/**
 * 26-backend-code-review.md H4: with no explicit budget, only libvips'
 * ~268 MP default `limitInputPixels` applied — a 2 MB PNG at 16000x16000px
 * is 256 MP, under that default, and decodes to roughly 1 GB of RGBA. The
 * old implementation allocated that four times in sequence (one
 * `sharp(original).metadata()` plus three fresh `sharp(original)` decodes,
 * one per variant) on the single pinned Node process (`ecosystem.config.cjs`
 * pins `instances: 1`). 50 MP is generous for any real photograph or cover
 * image while ruling out the pathological case; `MediaService.upload()`
 * catches sharp's own error when this is exceeded and turns it into a typed
 * 422 rather than a 500, so an editor scanning a poster at high DPI is told
 * to downscale instead of taking the process down.
 */
export const MAX_INPUT_PIXELS = 50_000_000;

/**
 * 30-backend-finishing-prompt.md §2.6: `.clone()` on a `Buffer` input does
 * *not* share a single decode across the three variants below — each
 * `.clone().resize().webp().toBuffer()` call still runs its own libvips
 * decode of `original`. What `.clone()` actually shares is the *options*
 * object passed to the first `sharp(original, { limitInputPixels, pages: 1
 * })` call — `limitInputPixels` in particular, so every cloned pipeline
 * still enforces H4's 50 MP budget without repeating the option at each
 * call site.
 *
 * The real win, and it is a genuine one, is that the loop runs one variant
 * fully to completion (each `toBuffer()` is awaited before the next
 * iteration starts) rather than decoding all three up front — so peak RSS
 * is one decode's worth of pixel buffer, not the old implementation's four
 * simultaneous `sharp(original)` instances. That is exactly what H4 was
 * about; it just isn't a shared-decode optimisation.
 * `toBuffer({ resolveWithObject: true })` is a separate, smaller saving: a
 * variant's real output width comes back alongside its bytes, so reading
 * it never needs a second call on that output just for its metadata.
 */
export async function generateWebpVariants(original: Buffer): Promise<ImagePipelineResult> {
  const img = sharp(original, { limitInputPixels: MAX_INPUT_PIXELS, pages: 1 });
  const meta = await img.metadata();
  // EXIF orientation 5-8 means the stored pixels are rotated a quarter turn
  // from how the photo is meant to be seen; `.rotate()` below applies it, so
  // the reported dimensions must swap with it. (Uploads are already oriented
  // by sanitizeImageOriginal, making this a no-op there — it matters for the
  // seed tool, which feeds raw downloads straight in.)
  const quarterTurn = (meta.orientation ?? 1) >= 5;
  const width = (quarterTurn ? meta.height : meta.width) ?? 0;
  const height = (quarterTurn ? meta.width : meta.height) ?? 0;

  const variants: ImageVariant[] = [];
  for (const spec of VARIANT_SPECS) {
    const { data, info } = await img
      .clone()
      .rotate()
      .resize({ width: spec.width, withoutEnlargement: true })
      .webp()
      .toBuffer({ resolveWithObject: true });
    variants.push({ label: spec.label, width: info.width, buffer: data });
  }

  return { width, height, variants };
}

/**
 * The bytes worth keeping as the "original" for an uploaded image.
 *
 * A phone photo carries EXIF — GPS position, device, timestamps — and
 * /files/:publicId serves the stored original to anyone once its post is
 * published, so it would leak the photographer's (or a beneficiary's)
 * location. It also carries an orientation flag that the resized WebP
 * variants ignored, leaving portrait photos sideways. Re-encoding through
 * sharp with `.rotate()` bakes the orientation into the pixels, and sharp
 * writes no metadata unless asked to, so EXIF/XMP/ICC are all dropped.
 *
 * The container format is preserved (jpeg stays jpeg, …) because the stored
 * MIME type, extension and the public `/files` URL all key off it.
 *
 * Known trade-offs of re-encoding: an already well-compressed PNG can come
 * out slightly larger, and an animated WebP/AVIF keeps only its first frame
 * (`pages: 1`) — neither matters for the photos and scans this is for.
 *
 * Throws
 * sharp's "Input image exceeds pixel limit" for oversize input, same as
 * generateWebpVariants.
 */
export async function sanitizeImageOriginal(original: Buffer, ext: string): Promise<Buffer> {
  const img = sharp(original, { limitInputPixels: MAX_INPUT_PIXELS, pages: 1 }).rotate();
  switch (ext) {
    case 'jpg':
      return img.jpeg({ quality: 90 }).toBuffer();
    case 'png':
      return img.png().toBuffer();
    case 'webp':
      return img.webp({ quality: 90 }).toBuffer();
    case 'avif':
      return img.avif({ quality: 60 }).toBuffer();
    default:
      throw new Error(`sanitizeImageOriginal: unsupported image type ${ext}`);
  }
}
