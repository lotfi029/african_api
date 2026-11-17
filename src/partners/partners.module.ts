import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { MarkdownModule } from '../common/markdown/markdown.module.js';
import { ConfigModule } from '../config/config.module.js';
import { Partner } from '../database/entities/partner.entity.js';
import { MediaAsset } from '../database/entities/media-asset.entity.js';
import { MediaVariant } from '../database/entities/media-variant.entity.js';
import { MediaService } from '../media/media.service.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import { PartnersController } from './partners.controller.js';
import { PartnersPublicController } from './partners-public.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Partner, SiteSettings, MediaAsset, MediaVariant]), CacheModule, MarkdownModule, ConfigModule],
  controllers: [PartnersController, PartnersPublicController],
  // Same arrangement as LibraryModule: MediaService only needs its two
  // repositories and ConfigModule, so it is provided here for the logo rules.
  providers: [MediaService],
})
export class PartnersModule {}
