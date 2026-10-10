import { Body, Controller, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCookieAuth } from '@nestjs/swagger';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { matchProviderUrl, resolveProvider, youtubeHqDefaultUrl, youtubeMaxResUrl } from '../library/providers/provider-resolver.js';
import { ArtworkService } from '../media/artwork.service.js';
import { assertAltTextReady } from '../common/crud/crud.factory.js';
import type { RequestContext } from '../common/request-context.js';
import { UpdateSiteSettingsDto, type SiteLocation } from './dto/site-settings.dto.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { locationOf } from './site-location.js';

const SINGLETON_ID = '1';

type MapColumns = 'mapLat' | 'mapLng' | 'mapZoom' | 'mapLabelAr' | 'mapLabelEn' | 'mapProvider';

/** The settings row as the admin form sees it: the six map columns as one `location` object, the same shape the form sends. */
export type AdminSiteSettings = Omit<SiteSettings, MapColumns> & { location: SiteLocation | null };

function toAdminSettings(s: SiteSettings): AdminSiteSettings {
  const { mapLat: _lat, mapLng: _lng, mapZoom: _zoom, mapLabelAr: _ar, mapLabelEn: _en, mapProvider: _provider, ...rest } = s;
  return { ...rest, location: locationOf(s) };
}

/**
 * Singleton — `GET`/`PUT` only, no list, no delete (13-backend-build-plan.md
 * P8, trap 5). `002_seed.sql` inserts the one row; this service only ever
 * UPDATEs it, never INSERTs. Settings are association-wide, so admin-only
 * (`@Roles('admin')`), unlike the content collections editors can also manage.
 */
@Controller('admin/settings')
@Roles('admin')
@ApiCookieAuth()
export class SiteSettingsController {
  constructor(
    @InjectRepository(SiteSettings) private readonly repo: Repository<SiteSettings>,
    private readonly cache: CacheService,
    private readonly artwork: ArtworkService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    // 'partners': GET /partners serves the page intro (doc 51 §3.4).
    declarePurger('site_settings', 'home', 'partners');
  }

  @Get()
  async get(): Promise<AdminSiteSettings> {
    return toAdminSettings(await this.findSingleton());
  }

  @Put()
  async update(@Body() dto: UpdateSiteSettingsDto, @Req() req: RequestContext): Promise<AdminSiteSettings> {
    const entity = await this.findSingleton();
    const before = { ...entity };

    await this.assertLicenceFieldsUnchanged(dto, entity);
    // The form sends every field on each save: only a different value is a choice.
    const coverChosen = dto.introCoverAssetId !== undefined && dto.introCoverAssetId !== entity.introCoverAssetId;
    if (coverChosen && dto.introCoverAssetId) await this.assertCoverUsable(dto.introCoverAssetId);
    const previousSourceUrl = entity.introSourceUrl;

    const { location, ...fields } = dto;
    Object.assign(entity, fields);
    if (location !== undefined) {
      entity.mapLat = location ? location.lat.toFixed(6) : null;
      entity.mapLng = location ? location.lng.toFixed(6) : null;
      entity.mapZoom = location?.zoom ?? null;
      entity.mapLabelAr = location?.labelAr ?? null;
      entity.mapLabelEn = location?.labelEn || null;
      entity.mapProvider = location?.provider ?? null;
    }

    if (dto.introSourceUrl !== undefined) {
      if (dto.introSourceUrl) {
        const resolution = await resolveProvider(dto.introSourceUrl);
        if (resolution) {
          entity.introSourceType = resolution.provider.sourceType;
          entity.introSourceUrl = resolution.provider.canonicalUrl;
          entity.introEmbedUrl = resolution.provider.embedUrl || null;
        } else {
          entity.introSourceType = 'link';
          entity.introEmbedUrl = null;
        }
      } else {
        entity.introSourceType = null;
        entity.introEmbedUrl = null;
      }
    }

    // 016: a new YouTube link brings its own thumbnail, unless this same save
    // picked one. A failed download keeps the current thumbnail.
    if (!coverChosen && entity.introSourceUrl !== previousSourceUrl && entity.introSourceType === 'youtube') {
      const fetched = await this.fetchYoutubeCover(entity, req.user!.id);
      if (fetched) entity.introCoverAssetId = fetched;
    }

    return this.saveAndAudit(entity, before, req);
  }

  /**
   * 016: re-download the hero video's thumbnail from YouTube (a link saved
   * before 016 has none). Mirrors the library's refresh-cover: 409 when the
   * link isn't YouTube, 502 when the image can't be fetched — nothing changes.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('intro-cover/refresh')
  async refreshIntroCover(@Req() req: RequestContext): Promise<AdminSiteSettings> {
    const entity = await this.findSingleton();
    const before = { ...entity };
    if (entity.introSourceType !== 'youtube' || !entity.introSourceUrl) {
      throw new ProblemException(409, ErrorCode.COVER_NOT_REFRESHABLE, 'The hero video has no YouTube link to fetch a thumbnail from', {
        field: 'introSourceUrl',
      });
    }
    const fetched = await this.fetchYoutubeCover(entity, req.user!.id);
    if (!fetched) {
      throw new ProblemException(502, ErrorCode.ARTWORK_UNAVAILABLE, "YouTube's thumbnail could not be downloaded — the thumbnail is unchanged");
    }
    entity.introCoverAssetId = fetched;
    return this.saveAndAudit(entity, before, req);
  }

  private async fetchYoutubeCover(entity: SiteSettings, uploaderId: string): Promise<string | null> {
    // The stored link is already canonical; matching it needs no network call.
    const match = entity.introSourceUrl ? matchProviderUrl(entity.introSourceUrl) : null;
    if (match?.sourceType !== 'youtube') return null;
    const altAr = entity.videoTitleAr?.trim() || entity.heroTitleAr;
    return this.artwork.downloadFirst([youtubeMaxResUrl(match.providerRef), youtubeHqDefaultUrl(match.providerRef)], uploaderId, altAr);
  }

  /** An existing image with Arabic alt text — what every cover field requires. */
  private async assertCoverUsable(assetId: string): Promise<void> {
    const rows: { kind: string }[] = await this.dataSource.query('SELECT kind FROM media_assets WHERE id = ?', [assetId]);
    if (rows.length === 0) {
      throw new ProblemException(404, ErrorCode.NOT_FOUND, 'The chosen file no longer exists', { field: 'introCoverAssetId' });
    }
    if (rows[0].kind !== 'image') {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'The video thumbnail must be an image', { field: 'introCoverAssetId' });
    }
    await assertAltTextReady(this.dataSource, { introCoverAssetId: assetId });
  }

  private async saveAndAudit(entity: SiteSettings, before: SiteSettings, req: RequestContext): Promise<AdminSiteSettings> {
    entity.updatedBy = req.user!.id;
    const saved = await this.repo.save(entity); // save() on an existing PK issues UPDATE, never INSERT.

    this.cache.purgeTag('site_settings');
    this.cache.purgeTag('home');
    this.cache.purgeTag('partners');
    req.auditContext = {
      action: 'update',
      entityType: 'site_settings',
      entityId: saved.id,
      entityLabel: 'site settings',
      before,
      after: saved,
    };
    return toAdminSettings(saved);
  }

  /**
   * Doc 45 §E2: once a primary licence exists it owns the licence number and
   * authority (written through by licences-admin.controller.ts). The admin
   * form sends every field on each save, so an unchanged value is fine —
   * only an actual change is refused, naming the field.
   */
  private async assertLicenceFieldsUnchanged(dto: UpdateSiteSettingsDto, current: SiteSettings): Promise<void> {
    const norm = (v: string | null | undefined) => v?.trim() || null;
    const changed = (['licenceNo', 'authorityAr', 'authorityEn'] as const).find(
      (field) => dto[field] !== undefined && norm(dto[field]) !== norm(current[field]),
    );
    if (!changed) return;
    const rows: unknown[] = await this.repo.manager.query('SELECT 1 FROM licences WHERE is_primary = 1 LIMIT 1');
    if (rows.length > 0) {
      throw new ProblemException(409, ErrorCode.MANAGED_BY_LICENCE, 'The licence number and authority are set on the primary licence (Licences)', {
        field: changed,
      });
    }
  }

  private async findSingleton(): Promise<SiteSettings> {
    const row = await this.repo.findOne({ where: { id: SINGLETON_ID } });
    if (!row) {
      // 002_seed.sql always inserts this row; reaching here means the seed
      // was never applied — a genuine 500, not a client error.
      throw new Error('site_settings singleton row is missing — has 002_seed.sql been applied?');
    }
    return row;
  }
}
