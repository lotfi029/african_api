import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { ConfigModule } from '../config/config.module.js';
import { LibraryItem } from '../database/entities/library-item.entity.js';
import { LibraryDocument } from '../database/entities/library-document.entity.js';
import { MediaAsset } from '../database/entities/media-asset.entity.js';
import { MediaVariant } from '../database/entities/media-variant.entity.js';
import { MediaService } from '../media/media.service.js';
import { ArtworkService } from '../media/artwork.service.js';
import { LibraryItemsController } from './library-items.controller.js';
import { LibraryPublicController } from './library-public.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([LibraryItem, LibraryDocument, MediaAsset, MediaVariant]), CacheModule, ConfigModule],
  controllers: [LibraryItemsController, LibraryPublicController],
  // MediaService is instantiated here rather than importing MediaModule to
  // avoid a circular import (MediaModule has no reason to know about the
  // library) — it only needs the two repositories and ConfigModule, exactly
  // what MediaModule itself provides it.
  providers: [MediaService, ArtworkService],
})
export class LibraryModule {}
