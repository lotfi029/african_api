import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { MediaAsset, type MediaAssetKind } from '../database/entities/media-asset.entity.js';
import { MediaVariant } from '../database/entities/media-variant.entity.js';
import { MAX_INPUT_PIXELS, generateWebpVariants, sanitizeImageOriginal, type ImagePipelineResult, type SanitizedImage } from './image-pipeline.js';
import { runImageJob } from './image-queue.js';
import { checkLogo, fixLogo, type LogoFixOptions, type LogoReport } from './logo-check.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { CacheService } from '../cache/cache.service.js';
import { ASSET_OWNER_TAGS, ASSET_PUBLISH_TAG } from '../cache/asset-publish-tags.js';

/**
 * 30-backend-finishing-prompt.md §2.2: the tags `isPubliclyReadable`'s memo
 * is stored under — every collection that can own a media asset purges at
 * least one of these on a publish-affecting write: library-items (library,
 * home), documents/body-members/doc-categories/meetings/governance-bodies
 * (governance, home), posts (home, news), products/partners/channels/stats/
 * about-items (home), and the hand-written meeting-attachments controller
 * (governance), beneficiary posts and their attachments (beneficiaries, home),
 * and licences (licensing — doc 45 §E2). `partners` (doc 51 §3) is here
 * because GET /partners and /partners/:slug serve a logo's alt text and
 * preview state, so an edit to either must purge them too. Tagging the memo with all of these
 * therefore covers every one of the thirteen FK owners `isPubliclyReadable`'s query itself enumerates —
 * whichever owning row's publish state actually changed, one of its
 * collection's existing purge points invalidates this memo for free.
 */
export const ASSET_PUBLIC_MEMO_TAGS = ASSET_OWNER_TAGS;

/**
 * Doc 45 §B3: the storage integrity report's cache tag. Every write that
 * changes which files exist on disk (upload, dead-asset rebuild, preview,
 * delete) purges it here, in the service — the library module builds its own
 * MediaService instance, so a purge in media.controller.ts alone would miss
 * cover downloads.
 */
export const MEDIA_INTEGRITY_TAG = 'media-integrity';

/**
 * AFRICA-PERF-2.1: what `/files` needs to serve an asset, memoised in the
 * shared CacheService (one instance across modules, unlike MediaService) under
 * the tag `asset:<id>`. A public id never points at a different asset, so the
 * only invalidations are the writes below that change these fields or the
 * variant rows: rebuildIfMissing, setPdfPreview, setAltText and remove.
 */
export interface ServedAsset {
  id: string;
  publicId: string;
  kind: MediaAssetKind;
  storageKey: string;
  mimeType: string;
}
const SERVE_MEMO_TTL_MS = 10 * 60 * 1000;
const servingTag = (assetId: string) => `asset:${assetId}`;

/** One `?` per asset-id reference in the two ownership queries below (library_items and library_documents count twice). */
const OWNER_QUERY_PARAMS = 17;

// FR-F-02 governs (your decision) — 20 MB is the outer multipart body guard
// (main.ts / multer limits); these are the real per-kind limits checked
// here, after magic-byte detection.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** H4: media_assets.width_px/height_px are SMALLINT UNSIGNED — image-pipeline.ts's 24 MP budget still allows a degenerate thin image to exceed this in one dimension. */
const MAX_DIMENSION_PX = 65535;

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const ALLOWED_PDF_MIME = 'application/pdf';

/** Doc 45 §B1: a PDF preview is page 1 rendered by pdf.js in the admin's browser. */
const PREVIEW_MIME = new Set(['image/png', 'image/jpeg']);

export interface UploadResult {
  asset: MediaAsset;
  wasExisting: boolean;
}

export interface AssetUsage {
  entity: string;
  id: string;
  label: string;
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    @InjectRepository(MediaAsset) private readonly assetRepo: Repository<MediaAsset>,
    @InjectRepository(MediaVariant) private readonly variantRepo: Repository<MediaVariant>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ENV) private readonly env: Env,
    private readonly cache: CacheService,
  ) {}

  /**
   * The order is the security property (13-backend-build-plan.md P7):
   * magic-byte sniff (declared MIME/extension ignored) → allow-list check
   * (an unrecognised format, including SVG — file-type deliberately can't
   * detect it, being text/XML — is rejected simply by never matching the
   * allow-list) → per-kind size cap → checksum dedup → store → variants.
   */
  async upload(buffer: Buffer, originalName: string, uploadedBy: string | null, altAr: string | null = null): Promise<UploadResult> {
    const detected = await fileTypeFromBuffer(buffer);
    const kind = this.classify(detected?.mime);
    if (!kind) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'Unsupported file type');
    }

    const maxBytes = kind === 'image' ? MAX_IMAGE_BYTES : MAX_PDF_BYTES;
    if (buffer.length > maxBytes) {
      throw new ProblemException(
        400,
        ErrorCode.VALIDATION_FAILED,
        `File exceeds the ${maxBytes / (1024 * 1024)} MB limit for ${kind === 'image' ? 'images' : 'PDFs'}`,
      );
    }

    const checksum = createHash('sha256').update(buffer).digest('hex');

    // uq_assets_checksum collision: return the existing asset, never an
    // error — re-uploading the same file is normal editor behaviour
    // (trap 4).
    const existing = await this.assetRepo.findOne({ where: { checksumSha256: checksum } });
    if (existing) {
      return { asset: await this.rebuildIfMissing(existing, buffer, detected!.ext, altAr), wasExisting: true };
    }

    // What we store and serve as "the original". For images that is the
    // re-encoded, EXIF-free, upright copy (sanitizeImageOriginal), in the
    // format it returns (AVIF becomes WebP); the checksum above stays on the
    // raw upload so re-uploading the same file still dedups. AFRICA-PERF-1.1:
    // all sharp work runs first, in the shared one-at-a-time queue, and
    // nothing is written to disk until it has passed every check.
    let stored = buffer;
    let ext = detected!.ext as string;
    let mimeType = detected!.mime as string;
    let pipelineResult: ImagePipelineResult | null = null;
    if (kind === 'image') {
      try {
        const out = await this.processImage(buffer, ext);
        stored = out.original.buffer;
        ext = out.original.ext;
        mimeType = out.original.mime;
        pipelineResult = out.result;
      } catch (err) {
        this.rethrowPixelLimit(err);
        throw err;
      }
      if (pipelineResult.width > MAX_DIMENSION_PX || pipelineResult.height > MAX_DIMENSION_PX) {
        throw new ProblemException(422, ErrorCode.VALIDATION_FAILED, `Image dimensions exceed the ${MAX_DIMENSION_PX}px limit per side`);
      }
    }

    const publicId = randomUUID();
    const now = new Date();
    const dir = `assets/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
    await mkdir(path.join(this.env.STORAGE_ROOT, dir), { recursive: true });
    const storageKey = `${dir}/${publicId}.${ext}`;
    await writeFile(path.join(this.env.STORAGE_ROOT, storageKey), stored);

    let widthPx: number | null = null;
    let heightPx: number | null = null;
    const variantRows: { label: 'thumb' | 'card' | 'full'; storageKey: string; widthPx: number; sizeBytes: number }[] = [];

    if (pipelineResult) {
      const { width, height, variants } = pipelineResult;
      widthPx = width || null;
      heightPx = height || null;
      for (const v of variants) {
        const variantKey = `${dir}/${publicId}-${v.label}.webp`;
        await writeFile(path.join(this.env.STORAGE_ROOT, variantKey), v.buffer);
        variantRows.push({ label: v.label, storageKey: variantKey, widthPx: v.width, sizeBytes: v.buffer.length });
      }
    }

    const asset = await this.assetRepo.save(
      this.assetRepo.create({
        publicId,
        kind,
        mimeType,
        sizeBytes: stored.length,
        originalName,
        storageKey,
        checksumSha256: checksum,
        widthPx,
        heightPx,
        previewReady: kind === 'image',
        // I-2: a resolver-downloaded cover must not land as a bare, alt-less
        // image — that would satisfy `assertAltTextReady`'s check by simply
        // never being attached, since FR-F-03 blocks it at attach time, not
        // upload time; passing the provider's title here closes that gap.
        altAr,
        altEn: null,
        uploadedBy,
      }),
    );

    for (const v of variantRows) {
      await this.variantRepo.save(this.variantRepo.create({ assetId: asset.id, ...v }));
    }

    this.cache.purgeTag(MEDIA_INTEGRITY_TAG);
    return { asset, wasExisting: false };
  }

  /**
   * Doc 45 §B1/§A: an asset row whose original is missing on disk (the dev
   * fixture loaded into production pointed at files that only existed on one
   * laptop) is rebuilt when the same bytes are uploaded again — which is
   * exactly what a cover refresh does for a provider thumbnail the fixture
   * had downloaded. Everything is written at the row's existing storage keys,
   * so its publicId and every page that links it start working again.
   *
   * The row's alt text is kept; the caller's is used only where it is empty.
   * An asset whose original is present is returned untouched, as before.
   */
  private async rebuildIfMissing(existing: MediaAsset, buffer: Buffer, ext: string, altAr: string | null): Promise<MediaAsset> {
    if (!(await this.hasMissingFiles(existing))) return existing;

    this.logger.warn(`Rebuilding asset ${existing.id}: files were missing on disk`);
    let replacedKey: string | null = null;

    if (existing.kind === 'pdf') {
      await this.writeFileAtomic(existing.storageKey, buffer);
    } else {
      let original: SanitizedImage;
      let pipelineResult: ImagePipelineResult;
      try {
        ({ original, result: pipelineResult } = await this.processImage(buffer, ext));
      } catch (err) {
        this.rethrowPixelLimit(err);
        throw err;
      }
      const stored = original.buffer;
      // An AVIF asset from before AFRICA-PERF-1.1 comes back as WebP: move the
      // row to a key and MIME type that match the bytes, keeping its publicId.
      if (path.posix.extname(existing.storageKey) !== `.${original.ext}`) {
        replacedKey = existing.storageKey;
        existing.storageKey = existing.storageKey.replace(/\.[^./]+$/, `.${original.ext}`);
        existing.mimeType = original.mime;
      }
      await this.writeFileAtomic(existing.storageKey, stored);

      const dir = path.posix.dirname(existing.storageKey);
      const current = await this.variantRepo.find({ where: { assetId: existing.id } });
      for (const v of pipelineResult.variants) {
        const row = current.find((c) => c.label === v.label);
        const storageKey = row?.storageKey ?? `${dir}/${existing.publicId}-${v.label}.webp`;
        await this.writeFileAtomic(storageKey, v.buffer);
        await this.variantRepo.save(
          this.variantRepo.create({ ...row, assetId: existing.id, label: v.label, storageKey, widthPx: v.width, sizeBytes: v.buffer.length }),
        );
      }

      existing.sizeBytes = stored.length;
      existing.widthPx = pipelineResult.width || null;
      existing.heightPx = pipelineResult.height || null;
      existing.previewReady = true;
    }

    if (!existing.altAr && altAr) existing.altAr = altAr;
    const saved = await this.assetRepo.save(existing);
    this.cache.purgeTag(servingTag(existing.id));
    // Only after the row points at the new key; usually already gone.
    if (replacedKey) await this.deleteFile(replacedKey);

    this.cache.purgeTag(MEDIA_INTEGRITY_TAG);
    for (const tag of ASSET_PUBLIC_MEMO_TAGS) this.cache.purgeTag(tag);
    return saved;
  }

  /**
   * Doc 45 §B1: stores an uploaded page-1 render (PNG or JPEG, drawn by pdf.js
   * in the admin's browser) as the PDF's own thumb/card/full variants, so
   * /files/:publicId/:variant serves it behind the PDF's own publication gate.
   * The render itself is not kept — only the WebP variants are served.
   *
   * New files get a versioned name, so a replaced preview never overwrites a
   * file a browser may still be reading; the old ones are deleted only after
   * the new rows are committed.
   */
  async setPdfPreview(id: string, buffer: Buffer): Promise<MediaAsset> {
    const asset = await this.findById(id);
    if (asset.kind !== 'pdf') {
      throw new ProblemException(409, ErrorCode.PREVIEW_NOT_PDF, 'A preview can only be attached to a PDF');
    }

    const detected = await fileTypeFromBuffer(buffer);
    if (!detected || !PREVIEW_MIME.has(detected.mime)) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'The preview must be a PNG or JPEG image');
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, `The preview exceeds the ${MAX_IMAGE_BYTES / (1024 * 1024)} MB limit`);
    }

    let pipelineResult: ImagePipelineResult;
    try {
      pipelineResult = await runImageJob(() => generateWebpVariants(buffer));
    } catch (err) {
      this.rethrowPixelLimit(err);
      throw err;
    }

    const dir = path.posix.dirname(asset.storageKey);
    const version = Date.now();
    const rows: { label: MediaVariant['label']; storageKey: string; widthPx: number; sizeBytes: number }[] = [];
    try {
      for (const v of pipelineResult.variants) {
        const storageKey = `${dir}/${asset.publicId}-${v.label}-p${version}.webp`;
        await this.writeFileAtomic(storageKey, v.buffer);
        rows.push({ label: v.label, storageKey, widthPx: v.width, sizeBytes: v.buffer.length });
      }
    } catch (err) {
      for (const r of rows) await this.deleteFile(r.storageKey);
      throw err;
    }

    let old: MediaVariant[] = [];
    try {
      await this.dataSource.transaction(async (manager) => {
        // Two uploads at once: the lock makes the second read the first's
        // rows as its "old" ones, so neither leaves files orphaned on disk.
        await manager.query('SELECT id FROM media_assets WHERE id = ? FOR UPDATE', [asset.id]);
        old = await manager.find(MediaVariant, { where: { assetId: asset.id } });
        await manager.delete(MediaVariant, { assetId: asset.id });
        for (const r of rows) await manager.insert(MediaVariant, { assetId: asset.id, ...r });
        await manager.update(MediaAsset, { id: asset.id }, { previewReady: true });
      });
    } catch (err) {
      for (const r of rows) await this.deleteFile(r.storageKey);
      throw err;
    }
    // Before the old files go, so a memoised key never outlives its file.
    this.cache.purgeTag(servingTag(asset.id));
    for (const o of old) await this.deleteFile(o.storageKey);

    this.cache.purgeTag(MEDIA_INTEGRITY_TAG);
    return this.findById(id);
  }

  /** Sanitize, then variants, as one queued job (AFRICA-PERF-1.1): the slot covers sharp work only. */
  private processImage(buffer: Buffer, ext: string): Promise<{ original: SanitizedImage; result: ImagePipelineResult }> {
    return runImageJob(async () => {
      const original = await sanitizeImageOriginal(buffer, ext);
      return { original, result: await generateWebpVariants(original.buffer) };
    });
  }

  private isPixelLimitError(err: unknown): boolean {
    return err instanceof Error && err.message === 'Input image exceeds pixel limit';
  }

  /**
   * H4: sharp's own limitInputPixels guard (image-pipeline.ts) throws a plain
   * Error with this exact message. Surfaced as a typed 422 — an editor
   * scanning a poster at high DPI needs to know to downscale, not receive a
   * generic 500. Returns normally for any other error so the caller rethrows it.
   */
  private rethrowPixelLimit(err: unknown): void {
    if (!this.isPixelLimitError(err)) return;
    throw new ProblemException(
      422,
      ErrorCode.VALIDATION_FAILED,
      `Image is too large to process (over the ${MAX_INPUT_PIXELS / 1_000_000}-megapixel limit) — please downscale it and try again.`,
    );
  }

  /**
   * Partner logo checks (library & partners redesign): the stored original's
   * format, size, dimensions, ratio, background, margins, colours and
   * lightness — see logo-check.ts. 409 for a PDF; 404 if the file is gone.
   */
  async logoReport(id: string): Promise<LogoReport> {
    const asset = await this.findById(id);
    const buffer = await this.readImageOriginal(asset);
    return runImageJob(() => checkLogo(buffer, { mimeType: asset.mimeType, sizeBytes: Number(asset.sizeBytes) }));
  }

  /**
   * A fixed copy of a logo (background removed and/or trimmed), saved as a
   * new PNG asset with the original's alt text. The original is untouched —
   * it may be used elsewhere — and the editor chooses which to keep.
   */
  async fixLogoAsset(id: string, opts: LogoFixOptions, uploadedBy: string): Promise<MediaAsset> {
    const asset = await this.findById(id);
    const buffer = await this.readImageOriginal(asset);
    const fixed = await runImageJob(() => fixLogo(buffer, opts));
    const base = asset.originalName.replace(/\.[^.]+$/, '');
    const { asset: created } = await this.upload(fixed, `${base}-logo.png`, uploadedBy, asset.altAr);
    if (asset.altEn && !created.altEn) return this.setAltText(created.id, created.altAr ?? asset.altAr ?? '', asset.altEn);
    return created;
  }

  private async readImageOriginal(asset: MediaAsset): Promise<Buffer> {
    if (asset.kind !== 'image') {
      throw new ProblemException(409, ErrorCode.VALIDATION_FAILED, 'Only an image can be checked as a logo', { field: 'logoAssetId' });
    }
    try {
      return await readFile(path.join(this.env.STORAGE_ROOT, asset.storageKey));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ProblemException(404, ErrorCode.NOT_FOUND, 'The image file is missing on disk');
      throw err;
    }
  }

  async findByPublicId(publicId: string): Promise<MediaAsset | null> {
    return this.assetRepo.findOne({ where: { publicId } });
  }

  async findById(id: string): Promise<MediaAsset> {
    const asset = await this.assetRepo.findOne({ where: { id } });
    if (!asset) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'File not found');
    return asset;
  }

  async findVariant(assetId: string, label: string): Promise<MediaVariant | null> {
    return this.variantRepo.findOne({ where: { assetId, label: label as MediaVariant['label'] } });
  }

  /** `/files` only (AFRICA-PERF-2.1): findByPublicId through the memo. A miss is not memoised. */
  async findForServing(publicId: string): Promise<ServedAsset | null> {
    const key = `serve-asset:${publicId}`;
    const hit = this.cache.getMemo<ServedAsset>(key);
    if (hit) return hit;
    const asset = await this.findByPublicId(publicId);
    if (!asset) return null;
    const served: ServedAsset = { id: asset.id, publicId: asset.publicId, kind: asset.kind, storageKey: asset.storageKey, mimeType: asset.mimeType };
    this.cache.setMemo(key, served, [servingTag(asset.id)], SERVE_MEMO_TTL_MS);
    return served;
  }

  /** `/files` only: a variant's storage key through the memo. A miss is not memoised. */
  async findVariantForServing(assetId: string, label: string): Promise<{ storageKey: string } | null> {
    const key = `serve-variant:${assetId}:${label}`;
    const hit = this.cache.getMemo<{ storageKey: string }>(key);
    if (hit) return hit;
    const variant = await this.findVariant(assetId, label);
    if (!variant) return null;
    const served = { storageKey: variant.storageKey };
    this.cache.setMemo(key, served, [servingTag(assetId)], SERVE_MEMO_TTL_MS);
    return served;
  }

  /**
   * NFR-12 (7.6): this was the only admin list not on the standard
   * `{data,total,page,limit}` envelope B3-2 standardised, and the file
   * library is precisely the collection that grows without bound — fixing
   * both at once. No active consumer to break: nothing in `african_web`
   * reads this yet beyond the stale generated `api-types.admin.ts` (Session
   * B, the admin dashboard, hasn't started), unlike the public governance/
   * language routes this task also touches.
   */
  async list(offset: number, limit: number): Promise<{ data: MediaAsset[]; total: number }> {
    const [data, total] = await this.assetRepo.findAndCount({ order: { createdAt: 'DESC' }, skip: offset, take: limit });
    return { data, total };
  }

  /**
   * 30-backend-finishing-prompt.md §2.5 (task 5): lets `media.controller.ts`
   * report the real total on a `beyondMaxOffset` page without paying for
   * `findAndCount`'s row hydration it would then throw away.
   */
  async count(): Promise<number> {
    return this.assetRepo.count();
  }

  /**
   * H5: `/files/:publicId` used to stream any asset by id with no publish
   * check at all — the class comment's "UUIDs aren't enumerable" is true
   * and is not an authorisation control. An unpublished financial report
   * attached to an unpublished `documents` row was fetchable anonymously
   * and permanently by anyone who obtained the UUID, and `sendFile` set a
   * one-year immutable cache header on it.
   *
   * Same thirteen-FK enumeration as `findUsages`, but as an existence check
   * joined to each owning row's `is_published` rather than a usage list —
   * an asset is publicly readable only if at least one row referencing it
   * is itself published. `meeting_attachments` has no publish flag of its
   * own, so it joins through to its parent meeting's. An asset referenced
   * by no row at all (never attached, or its only reference deleted) is
   * therefore never public — there is nothing published for it to inherit
   * publication from.
   *
   * 30-backend-finishing-prompt.md §2.2: memoised in `CacheService`'s
   * boolean memo store. `files.controller.ts`'s two routes are
   * `@SkipThrottle()`d as the hottest read path in the API (B1-1); without
   * this, every `/files/:publicId/:variant` request ran three queries where
   * it used to run two — `findByPublicId` + this thirteen-branch UNION +
   * `findVariant` — and a single twenty-cover page multiplied that into
   * sixty queries and twenty unions. See ASSET_PUBLIC_MEMO_TAGS above for
   * why those five tags are enough to have this invalidated by every
   * owning collection's existing purge. The H5 smoke case already proves
   * the invalidation end-to-end: it caches a `false` for an unpublished
   * asset, publishes the owning row, and requires the very next anonymous
   * fetch to see a fresh `true`.
   */
  async isPubliclyReadable(assetId: string): Promise<boolean> {
    const key = `asset-public:${assetId}`;
    const memoised = this.cache.getMemo(key);
    if (memoised !== undefined) return memoised;

    const since = this.cache.mark();
    const isPublic = await this.queryIsPubliclyReadable(assetId);
    // AFRICA-PERF-2.3: under its own tag; purging any owner tag still drops it (cache.service.ts).
    // `since`: an unpublish that lands during the query must not be undone by this write.
    this.cache.setMemo(key, isPublic, [ASSET_PUBLISH_TAG], undefined, since);
    return isPublic;
  }

  private async queryIsPubliclyReadable(assetId: string): Promise<boolean> {
    // TypeORM's mysql2 driver returns a computed EXISTS(...) column as the
    // *string* "1"/"0", not a JS number — confirmed directly against this
    // connection, the same driver behaviour `submissions.controller.ts`
    // already works around with `Number(total)`. A strict `=== 1` here
    // would silently always be false, i.e. this gate would deny every
    // asset including published ones.
    const [row] = await this.dataSource.query<{ isPublic: number | string }[]>(
      `SELECT EXISTS(
         SELECT 1 FROM library_items WHERE (cover_asset_id = ? OR file_asset_id = ?) AND is_published = 1
         UNION ALL SELECT 1 FROM documents WHERE asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM meetings m JOIN governance_bodies b ON b.id = m.body_id WHERE m.minutes_asset_id = ? AND m.is_published = 1 AND b.is_published = 1
         UNION ALL SELECT 1 FROM posts WHERE cover_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM products WHERE image_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM partners WHERE logo_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM body_members bm JOIN governance_bodies b ON b.id = bm.body_id WHERE bm.photo_asset_id = ? AND bm.is_published = 1 AND b.is_published = 1
         UNION ALL SELECT 1 FROM channels WHERE icon_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM meeting_attachments ma JOIN meetings m ON m.id = ma.meeting_id JOIN governance_bodies b ON b.id = m.body_id WHERE ma.asset_id = ? AND m.is_published = 1 AND b.is_published = 1
         UNION ALL SELECT 1 FROM beneficiary_posts WHERE cover_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM beneficiary_post_attachments ba JOIN beneficiary_posts bp ON bp.id = ba.post_id WHERE ba.asset_id = ? AND bp.is_published = 1
         UNION ALL SELECT 1 FROM licences WHERE asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM site_settings WHERE intro_cover_asset_id = ?
         UNION ALL SELECT 1 FROM library_documents WHERE (cover_asset_id = ? OR file_asset_id = ?) AND is_published = 1
         UNION ALL SELECT 1 FROM governance_bodies WHERE cover_asset_id = ? AND is_published = 1
       ) AS isPublic`,
      Array<string>(OWNER_QUERY_PARAMS).fill(assetId),
    );
    return Number(row?.isPublic) === 1;
  }

  /** An image with no Arabic alt text cannot be attached to anything (FR-F-03). */
  async setAltText(id: string, altAr: string, altEn: string | null): Promise<MediaAsset> {
    const asset = await this.findById(id);
    asset.altAr = altAr;
    asset.altEn = altEn;
    const saved = await this.assetRepo.save(asset);
    this.cache.purgeTag(servingTag(id));
    return saved;
  }

  /**
   * B1-3: called fire-and-forget from files.controller.ts (not awaited),
   * so a failure here must never become an unhandled rejection — caught and
   * logged instead of thrown.
   */
  async incrementDownloadCount(publicId: string): Promise<void> {
    try {
      await this.dataSource.query(
        'UPDATE documents SET download_count = download_count + 1 WHERE asset_id = (SELECT id FROM media_assets WHERE public_id = ?)',
        [publicId],
      );
    } catch (err) {
      this.logger.error(`Failed to increment download count for ${publicId}`, err instanceof Error ? err.stack : String(err));
    }
  }

  /**
   * Every FK with ON DELETE RESTRICT pointing at media_assets, all thirteen
   * tables (12-database.md §5 — the conformance pass added channels and
   * meeting_attachments, the two that get forgotten; beneficiary_posts and
   * beneficiary_post_attachments joined them with migrations 006/007, licences
   * with 010). ER_ROW_IS_REFERENCED_2
   * (trap 3) is the backstop this query exists to make unnecessary; the
   * global filter still maps it if some future write path bypasses this.
   *
   * isPubliclyReadable() above lists the same owners — add an owner here, add
   * it there too (library_documents and governance_bodies were missing from
   * both until the Nov 2026 review). OWNER_QUERY_PARAMS counts the `?`s.
   */
  async findUsages(assetId: string): Promise<AssetUsage[]> {
    const rows = await this.dataSource.query<AssetUsage[]>(
      `SELECT 'library_items' AS entity, id, title_ar AS label FROM library_items WHERE cover_asset_id = ? OR file_asset_id = ?
       UNION ALL SELECT 'documents',  id, title_ar FROM documents  WHERE asset_id = ?
       UNION ALL SELECT 'meetings',   id, title_ar FROM meetings   WHERE minutes_asset_id = ?
       UNION ALL SELECT 'posts',      id, title_ar FROM posts      WHERE cover_asset_id = ?
       UNION ALL SELECT 'products',   id, title_ar FROM products   WHERE image_asset_id = ?
       UNION ALL SELECT 'partners',   id, name_ar  FROM partners   WHERE logo_asset_id = ?
       UNION ALL SELECT 'members',    id, name_ar  FROM body_members WHERE photo_asset_id = ?
       UNION ALL SELECT 'channels',   id, label_ar FROM channels   WHERE icon_asset_id = ?
       UNION ALL SELECT 'meeting_attachments', meeting_id, CAST(id AS CHAR)
                        FROM meeting_attachments WHERE asset_id = ?
       UNION ALL SELECT 'beneficiary_posts', id, title_ar FROM beneficiary_posts WHERE cover_asset_id = ?
       UNION ALL SELECT 'beneficiary_post_attachments', bp.id, bp.title_ar
                        FROM beneficiary_post_attachments ba JOIN beneficiary_posts bp ON bp.id = ba.post_id WHERE ba.asset_id = ?
       UNION ALL SELECT 'licences',   id, title_ar FROM licences   WHERE asset_id = ?
       UNION ALL SELECT 'site_settings', id, 'الواجهة والفيديو' FROM site_settings WHERE intro_cover_asset_id = ?
       UNION ALL SELECT 'library_documents', id, title_ar FROM library_documents WHERE cover_asset_id = ? OR file_asset_id = ?
       UNION ALL SELECT 'governance_bodies', id, name_ar FROM governance_bodies WHERE cover_asset_id = ?`,
      Array<string>(OWNER_QUERY_PARAMS).fill(assetId),
    );
    return rows;
  }

  async remove(id: string): Promise<MediaAsset> {
    const asset = await this.findById(id);
    const usages = await this.findUsages(asset.id);
    if (usages.length > 0) {
      throw new ProblemException(409, ErrorCode.ASSET_IN_USE, 'File is in use', { usages });
    }

    const variants = await this.variantRepo.find({ where: { assetId: asset.id } });
    await this.assetRepo.remove(asset); // cascades media_variants at the DB level too

    await this.deleteFile(asset.storageKey);
    for (const v of variants) {
      await this.deleteFile(v.storageKey);
    }

    this.cache.purgeTag(MEDIA_INTEGRITY_TAG);
    // `id`, not `asset.id`: TypeORM's remove() clears the entity's id.
    this.cache.purgeTag(servingTag(id));
    return asset;
  }

  private classify(mime: string | undefined): MediaAssetKind | null {
    if (!mime) return null;
    if (ALLOWED_IMAGE_MIME.has(mime)) return 'image';
    if (mime === ALLOWED_PDF_MIME) return 'pdf';
    return null;
  }

  /** The original, and for an image its three variants (a PDF's preview variants are the preview upload's job, not this one's). */
  private async hasMissingFiles(asset: MediaAsset): Promise<boolean> {
    if (!(await this.fileExists(asset.storageKey))) return true;
    if (asset.kind !== 'image') return false;
    const variants = await this.variantRepo.find({ where: { assetId: asset.id } });
    if (variants.length < 3) return true;
    for (const v of variants) {
      if (!(await this.fileExists(v.storageKey))) return true;
    }
    return false;
  }

  private async fileExists(storageKey: string): Promise<boolean> {
    try {
      await stat(path.join(this.env.STORAGE_ROOT, storageKey));
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw err;
    }
  }

  /** Written beside the target, then renamed over it: a crash never leaves a half-written file at a key /files serves. */
  private async writeFileAtomic(storageKey: string, data: Buffer): Promise<void> {
    const target = path.join(this.env.STORAGE_ROOT, storageKey);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp-${randomUUID()}`;
    try {
      await writeFile(tmp, data);
      await rename(tmp, target);
    } catch (err) {
      await unlink(tmp).catch(() => undefined);
      throw err;
    }
  }

  private async deleteFile(storageKey: string): Promise<void> {
    try {
      await unlink(path.join(this.env.STORAGE_ROOT, storageKey));
    } catch {
      // Already gone, or never written — not fatal to the delete itself.
    }
  }
}
