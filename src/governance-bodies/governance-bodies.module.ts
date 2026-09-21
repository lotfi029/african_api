import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { GovernanceBody } from '../database/entities/governance-body.entity.js';
import { GovernanceBodiesController } from './governance-bodies.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([GovernanceBody]), CacheModule],
  controllers: [GovernanceBodiesController],
})
export class GovernanceBodiesModule {}
