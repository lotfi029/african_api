import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { Stat } from '../database/entities/stat.entity.js';
import { StatsController } from './stats.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Stat]), CacheModule],
  controllers: [StatsController],
})
export class StatsModule {}
