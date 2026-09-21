import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { Post } from '../database/entities/post.entity.js';
import { PostsController } from './posts.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Post]), CacheModule],
  controllers: [PostsController],
})
export class PostsModule {}
