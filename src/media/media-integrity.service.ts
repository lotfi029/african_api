import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { CacheService } from '../cache/cache.service.js';
import { MEDIA_INTEGRITY_TAG, MediaService, type AssetUsage } from './media.service.js';
import type { LibraryItemType } from '../database/entities/library-item.entity.js';
import type { ChannelType } from '../database/entities/channel.entity.js';
import { storedChannelFailsRules } from '../channels/channel-icons.js';

export interface MissingOriginal {
  id: string;
  publicId: string;
  kind: string;
  originalName: string;
  usedBy: AssetUsage[];
}

export interface MissingVariant {
  assetId: string;
  label: string;
}

/** Doc 49 §1: published rows that render without an image (ids as strings). */
export interface CoverageReport {
  libraryWithoutCover: Record<LibraryItemType, string[]>;
  newsWithoutCover: string[];
  membersWithoutPhoto: string[];
  /** Doc 51 §2: published members with no brief in either language — every member has a profile page now, so these read thin. */
  membersWithoutBrief: string[];
  /** Doc 51 §3 (D5): published partners shown on /home with no logo — saved before migration 015, refused on their next edit until a logo is added or show-on-home is turned off. */
  partnersOnHomeWithoutLogo: string[];
  /** Doc 49 §4.3: published channels saved before the URL rules that would fail them now — still served, fixed by an edit. */
  channelsFailingUrlRules: string[];
}

/** AFRICA-FIX H3: the counts at a glance; a non-zero missing count is the 1 Oct storage loss. */
export interface IntegritySummary {
  assetsChecked: number;
  missingOriginals: number;
  missingVariants: number;
}

interface FileReport {
  missingOriginals: MissingOriginal[];
  missingVariants: MissingVariant[];
  summary: IntegritySummary;
  checkedAt: string;
}

export interface IntegrityReport extends FileReport {
  coverage: CoverageReport;
}

const LIBRARY_TYPES: LibraryItemType[] = ['audio', 'video', 'podcast', 'image'];

const CACHE_KEY = 'media-integrity:report';
const CACHE_TTL_MS = 10 * 60 * 1000;
const STAT_CONCURRENCY = 8;

/**
 * Doc 45 §B3: every media_assets row and media_variants row whose file is not
 * on disk under STORAGE_ROOT. Production's dev-fixture rows (doc 45 §1) are
 * the case this exists for: it lists exactly which assets are dead and what
 * still points at them, so §A4's clean-up deletes those and nothing else.
 *
 * Read-only. Stats run eight at a time so a large library doesn't open
 * thousands of file handles at once; the report is cached for ten minutes
 * and purged by every media write (MEDIA_INTEGRITY_TAG).
 *
 * Doc 49 §1: `coverage` lists published rows with no image — how the gaps
 * are found after a deploy. It is never cached (a few indexed id-only
 * queries on an admin route), so an edit to news, members or library items
 * shows up on the next request without this service listening for those
 * collections' cache tags.
 */
@Injectable()
export class MediaIntegrityService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ENV) private readonly env: Env,
    private readonly mediaService: MediaService,
    private readonly cache: CacheService,
  ) {}

  async report(): Promise<IntegrityReport> {
    const [files, coverage] = await Promise.all([this.fileReport(), this.coverage()]);
    return { ...files, coverage };
  }

  async coverage(): Promise<CoverageReport> {
    const ids = async (sql: string): Promise<string[]> => (await this.dataSource.query<{ id: string }[]>(sql)).map((r) => String(r.id));
    const library = await this.dataSource.query<{ id: string; type: LibraryItemType }[]>(
      'SELECT id, type FROM library_items WHERE is_published = 1 AND cover_asset_id IS NULL ORDER BY id',
    );
    const libraryWithoutCover = Object.fromEntries(LIBRARY_TYPES.map((t) => [t, [] as string[]])) as Record<LibraryItemType, string[]>;
    for (const row of library) libraryWithoutCover[row.type]?.push(String(row.id));
    const channels = await this.dataSource.query<{ id: string; type: ChannelType; value: string | null; url: string | null }[]>(
      'SELECT id, type, value, url FROM channels WHERE is_published = 1 ORDER BY id',
    );
    return {
      libraryWithoutCover,
      newsWithoutCover: await ids('SELECT id FROM posts WHERE is_published = 1 AND cover_asset_id IS NULL ORDER BY id'),
      membersWithoutPhoto: await ids('SELECT id FROM body_members WHERE is_published = 1 AND photo_asset_id IS NULL ORDER BY id'),
      membersWithoutBrief: await ids(
        "SELECT id FROM body_members WHERE is_published = 1 AND COALESCE(TRIM(brief_ar), '') = '' AND COALESCE(TRIM(brief_en), '') = '' ORDER BY id",
      ),
      partnersOnHomeWithoutLogo: await ids('SELECT id FROM partners WHERE is_published = 1 AND show_on_home = 1 AND logo_asset_id IS NULL ORDER BY id'),
      channelsFailingUrlRules: channels.filter(storedChannelFailsRules).map((c) => String(c.id)),
    };
  }

  private async fileReport(): Promise<FileReport> {
    const cached = this.cache.get<FileReport>(CACHE_KEY);
    if (cached) return cached;

    const assets = await this.dataSource.query<{ id: string; publicId: string; kind: string; originalName: string; storageKey: string }[]>(
      'SELECT id, public_id AS publicId, kind, original_name AS originalName, storage_key AS storageKey FROM media_assets ORDER BY id',
    );
    const variants = await this.dataSource.query<{ assetId: string; label: string; storageKey: string }[]>(
      'SELECT asset_id AS assetId, label, storage_key AS storageKey FROM media_variants ORDER BY asset_id, label',
    );

    const deadAssets = await this.filterMissing(assets);
    const deadVariants = await this.filterMissing(variants);

    const missingOriginals: MissingOriginal[] = [];
    for (const a of deadAssets) {
      missingOriginals.push({
        id: String(a.id),
        publicId: a.publicId,
        kind: a.kind,
        originalName: a.originalName,
        usedBy: await this.mediaService.findUsages(String(a.id)),
      });
    }

    const report: FileReport = {
      missingOriginals,
      missingVariants: deadVariants.map((v) => ({ assetId: String(v.assetId), label: v.label })),
      summary: { assetsChecked: assets.length, missingOriginals: missingOriginals.length, missingVariants: deadVariants.length },
      checkedAt: new Date().toISOString(),
    };
    this.cache.set(CACHE_KEY, report, [MEDIA_INTEGRITY_TAG], CACHE_TTL_MS);
    return report;
  }

  private async filterMissing<T extends { storageKey: string }>(rows: T[]): Promise<T[]> {
    const missing: boolean[] = Array.from({ length: rows.length }, () => false);
    let next = 0;
    const worker = async () => {
      while (next < rows.length) {
        const i = next++;
        missing[i] = !(await this.exists(rows[i].storageKey));
      }
    };
    await Promise.all(Array.from({ length: Math.min(STAT_CONCURRENCY, rows.length) }, worker));
    return rows.filter((_, i) => missing[i]);
  }

  private async exists(storageKey: string): Promise<boolean> {
    try {
      return (await stat(path.join(this.env.STORAGE_ROOT, storageKey))).isFile();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return false;
      throw err;
    }
  }
}
