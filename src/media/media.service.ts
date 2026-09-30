import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { MediaAsset, type MediaAssetKind } from '../database/entities/media-asset.entity.js';
import { MediaVariant } from '../database/entities/media-variant.entity.js';
import { generateWebpVariants, sanitizeImageOriginal } from './image-pipeline.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { CacheService } from '../cache/cache.service.js';

/**
 * 30-backend-finishing-prompt.md §2.2: the tags `isPubliclyReadable`'s memo
 * is stored under — every collection that can own a media asset purges at
 * least one of these on a publish-affecting write: library-items (library,
 * home), documents/body-members/doc-categories/meetings/governance-bodies
 * (governance, home), posts (home, news), products/partners/channels/stats/
 * about-items (home), and the hand-written meeting-attachments controller
 * (governance), beneficiary posts and their attachments (beneficiaries, home).
 * Tagging the memo with all five therefore covers every one
 * of the eleven FK owners `isPubliclyReadable`'s query itself enumerates —
 * whichever owning row's publish state actually changed, one of its
 * collection's existing purge points invalidates this memo for free.
 */
const ASSET_PUBLIC_MEMO_TAGS = ['home', 'news', 'governance', 'library', 'beneficiaries'];

/** One `?` per asset-id reference in the two ownership queries below (library_items counts twice). */
const OWNER_QUERY_PARAMS = 12;

// FR-F-02 governs (your decision) — 20 MB is the outer multipart body guard
// (main.ts / multer limits); these are the real per-kind limits checked
// here, after magic-byte detection.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** H4: media_assets.width_px/height_px are SMALLINT UNSIGNED — image-pipeline.ts's 50 MP budget still allows a degenerate thin image to exceed this in one dimension. */
const MAX_DIMENSION_PX = 65535;

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const ALLOWED_PDF_MIME = 'application/pdf';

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
      return { asset: existing, wasExisting: true };
    }

    const publicId = randomUUID();
    const now = new Date();
    const dir = `assets/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
    await mkdir(path.join(this.env.STORAGE_ROOT, dir), { recursive: true });

    const ext = detected!.ext;
    const storageKey = `${dir}/${publicId}.${ext}`;

    // What we store and serve as "the original". For images that is the
    // re-encoded, EXIF-free, upright copy (sanitizeImageOriginal); the
    // checksum above stays on the raw upload so re-uploading the same file
    // still dedups. H4: the pixel-limit error can surface here first.
    let stored = buffer;
    if (kind === 'image') {
      try {
        stored = await sanitizeImageOriginal(buffer, ext);
      } catch (err) {
        this.rethrowPixelLimit(err);
        throw err;
      }
    }
    await writeFile(path.join(this.env.STORAGE_ROOT, storageKey), stored);

    let widthPx: number | null = null;
    let heightPx: number | null = null;
    const variantRows: { label: 'thumb' | 'card' | 'full'; storageKey: string; widthPx: number; sizeBytes: number }[] = [];

    if (kind === 'image') {
      let pipelineResult: Awaited<ReturnType<typeof generateWebpVariants>>;
      try {
        pipelineResult = await generateWebpVariants(stored);
      } catch (err) {
        // The original was already written to disk above; clean it up so a
        // rejected upload doesn't orphan it.
        if (this.isPixelLimitError(err)) await this.deleteFile(storageKey);
        this.rethrowPixelLimit(err);
        throw err;
      }

      const { width, height, variants } = pipelineResult;

      if (width > MAX_DIMENSION_PX || height > MAX_DIMENSION_PX) {
        await this.deleteFile(storageKey);
        throw new ProblemException(422, ErrorCode.VALIDATION_FAILED, `Image dimensions exceed the ${MAX_DIMENSION_PX}px limit per side`);
      }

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
        mimeType: detected!.mime,
        sizeBytes: stored.length,
        originalName,
        storageKey,
        checksumSha256: checksum,
        widthPx,
        heightPx,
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

    return { asset, wasExisting: false };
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
      'Image is too large to process (over the 50-megapixel limit) — please downscale it and try again.',
    );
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
   * Same eleven-FK enumeration as `findUsages`, but as an existence check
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
   * it used to run two — `findByPublicId` + this eleven-branch UNION +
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

    const isPublic = await this.queryIsPubliclyReadable(assetId);
    this.cache.setMemo(key, isPublic, ASSET_PUBLIC_MEMO_TAGS);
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
         UNION ALL SELECT 1 FROM meetings WHERE minutes_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM posts WHERE cover_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM products WHERE image_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM partners WHERE logo_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM body_members WHERE photo_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM channels WHERE icon_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM meeting_attachments ma JOIN meetings m ON m.id = ma.meeting_id WHERE ma.asset_id = ? AND m.is_published = 1
         UNION ALL SELECT 1 FROM beneficiary_posts WHERE cover_asset_id = ? AND is_published = 1
         UNION ALL SELECT 1 FROM beneficiary_post_attachments ba JOIN beneficiary_posts bp ON bp.id = ba.post_id WHERE ba.asset_id = ? AND bp.is_published = 1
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
    return this.assetRepo.save(asset);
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
   * Every FK with ON DELETE RESTRICT pointing at media_assets, all eleven
   * tables (12-database.md §5 — the conformance pass added channels and
   * meeting_attachments, the two that get forgotten; beneficiary_posts and
   * beneficiary_post_attachments joined them with migrations 006/007). ER_ROW_IS_REFERENCED_2
   * (trap 3) is the backstop this query exists to make unnecessary; the
   * global filter still maps it if some future write path bypasses this.
   *
   * scripts/lib/orphan-assets.mjs (doc 43) counts unreferenced assets with
   * the same eleven owners — add an owner here, add it there too.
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
                        FROM beneficiary_post_attachments ba JOIN beneficiary_posts bp ON bp.id = ba.post_id WHERE ba.asset_id = ?`,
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

    return asset;
  }

  private classify(mime: string | undefined): MediaAssetKind | null {
    if (!mime) return null;
    if (ALLOWED_IMAGE_MIME.has(mime)) return 'image';
    if (mime === ALLOWED_PDF_MIME) return 'pdf';
    return null;
  }

  private async deleteFile(storageKey: string): Promise<void> {
    try {
      await unlink(path.join(this.env.STORAGE_ROOT, storageKey));
    } catch {
      // Already gone, or never written — not fatal to the delete itself.
    }
  }
}
