import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { AboutItem } from '../database/entities/about-item.entity.js';
import { AboutItemsController } from './about-items.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([AboutItem]), CacheModule],
  controllers: [AboutItemsController],
})
export class AboutItemsModule {}
