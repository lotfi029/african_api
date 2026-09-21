import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '../config/config.module.js';
import { Post } from '../database/entities/post.entity.js';
import { LibraryItem } from '../database/entities/library-item.entity.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { PreviewController } from './preview.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Post, LibraryItem, Meeting]), ConfigModule],
  controllers: [PreviewController],
})
export class PreviewModule {}
