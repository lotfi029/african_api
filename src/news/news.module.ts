import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { MarkdownModule } from '../common/markdown/markdown.module.js';
import { ConfigModule } from '../config/config.module.js';
import { Post } from '../database/entities/post.entity.js';
import { NewsController } from './news.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Post]), CacheModule, MarkdownModule, ConfigModule],
  controllers: [NewsController],
})
export class NewsModule {}
