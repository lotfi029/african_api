import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { ConfigModule } from '../config/config.module.js';
import { LibraryDocument } from '../database/entities/library-document.entity.js';
import { LibraryDocumentsController } from './library-documents.controller.js';
import { LibraryDocumentsPublicController } from './library-documents-public.controller.js';

/** المكتبة: الكتب · الملفات (migration 021). */
@Module({
  imports: [TypeOrmModule.forFeature([LibraryDocument]), CacheModule, ConfigModule],
  controllers: [LibraryDocumentsController, LibraryDocumentsPublicController],
})
export class LibraryDocumentsModule {}
