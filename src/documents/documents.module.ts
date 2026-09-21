import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { Document } from '../database/entities/document.entity.js';
import { DocumentsController } from './documents.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Document]), CacheModule],
  controllers: [DocumentsController],
})
export class DocumentsModule {}
