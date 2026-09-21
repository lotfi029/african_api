import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { DocCategory } from '../database/entities/doc-category.entity.js';
import { DocCategoriesController } from './doc-categories.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([DocCategory]), CacheModule],
  controllers: [DocCategoriesController],
})
export class DocCategoriesModule {}
