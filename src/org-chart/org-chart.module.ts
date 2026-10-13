import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { OrgPosition } from '../database/entities/org-position.entity.js';
import { AdminOrgPositionsController } from './admin-org-positions.controller.js';
import { OrgChartController } from './org-chart.controller.js';

/** 018: the organisational structure — GET org-chart and admin/org-positions. */
@Module({
  imports: [TypeOrmModule.forFeature([OrgPosition, BodyMember]), CacheModule],
  controllers: [OrgChartController, AdminOrgPositionsController],
})
export class OrgChartModule {}
