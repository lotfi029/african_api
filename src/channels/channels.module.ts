import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { Channel } from '../database/entities/channel.entity.js';
import { ChannelsController } from './channels.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Channel]), CacheModule],
  controllers: [ChannelsController],
})
export class ChannelsModule {}
