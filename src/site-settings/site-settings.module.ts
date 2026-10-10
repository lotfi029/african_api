import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { ConfigModule } from '../config/config.module.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import { MediaAsset } from '../database/entities/media-asset.entity.js';
import { MediaVariant } from '../database/entities/media-variant.entity.js';
import { MediaService } from '../media/media.service.js';
import { ArtworkService } from '../media/artwork.service.js';
import { SiteSettingsController } from './site-settings.controller.js';

@Module({
  // MediaService/ArtworkService are provided here, as in LibraryModule, rather
  // than importing MediaModule: the hero video's thumbnail is downloaded into
  // the media library (016) and only the two repositories are needed for that.
  imports: [
    TypeOrmModule.forFeature([SiteSettings, MediaAsset, MediaVariant]),
    CacheModule,
    ConfigModule,
  ],
  controllers: [SiteSettingsController],
  providers: [MediaService, ArtworkService],
})
export class SiteSettingsModule {}
