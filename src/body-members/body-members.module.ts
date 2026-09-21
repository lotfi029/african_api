import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { BodyMembersController } from './body-members.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([BodyMember]), CacheModule],
  controllers: [BodyMembersController],
})
export class BodyMembersModule {}
