import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { resolveProvider } from '../library/providers/provider-resolver.js';
import type { RequestContext } from '../common/request-context.js';
import { UpdateSiteSettingsDto } from './dto/site-settings.dto.js';

const SINGLETON_ID = '1';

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
  ) {
    declarePurger('site_settings', 'home');
  }

  @Get()
  async get(): Promise<SiteSettings> {
    return this.findSingleton();
  }

  @Put()
  async update(@Body() dto: UpdateSiteSettingsDto, @Req() req: RequestContext): Promise<SiteSettings> {
    const entity = await this.findSingleton();
    const before = { ...entity };

    Object.assign(entity, dto);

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

    entity.updatedBy = req.user!.id;
    const saved = await this.repo.save(entity); // save() on an existing PK issues UPDATE, never INSERT.

    this.cache.purgeTag('site_settings');
    this.cache.purgeTag('home');
    req.auditContext = {
      action: 'update',
      entityType: 'site_settings',
      entityId: saved.id,
      entityLabel: 'site settings',
      before,
      after: saved,
    };
    return saved;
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
