import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MediaAsset } from '../database/entities/media-asset.entity.js';
import { MediaVariant } from '../database/entities/media-variant.entity.js';
import { ConfigModule } from '../config/config.module.js';
import { MediaService } from './media.service.js';
import { MediaController } from './media.controller.js';
import { MediaIntegrityService } from './media-integrity.service.js';
import { MediaNameRepairService } from './media-name-repair.service.js';
import { CacheModule } from '../cache/cache.module.js';

@Module({
  imports: [TypeOrmModule.forFeature([MediaAsset, MediaVariant]), ConfigModule, CacheModule],
  controllers: [MediaController],
  providers: [MediaService, MediaIntegrityService, MediaNameRepairService],
  exports: [MediaService],
})
export class MediaModule {}
