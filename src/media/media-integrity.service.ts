import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { CacheService } from '../cache/cache.service.js';
import { MEDIA_INTEGRITY_TAG, MediaService, type AssetUsage } from './media.service.js';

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

export interface IntegrityReport {
  missingOriginals: MissingOriginal[];
  missingVariants: MissingVariant[];
  checkedAt: string;
}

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
    const cached = this.cache.get<IntegrityReport>(CACHE_KEY);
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

    const report: IntegrityReport = {
      missingOriginals,
      missingVariants: deadVariants.map((v) => ({ assetId: String(v.assetId), label: v.label })),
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
