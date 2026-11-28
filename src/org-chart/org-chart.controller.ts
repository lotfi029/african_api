import { Controller, Get, UseInterceptors } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { OrgPosition } from '../database/entities/org-position.entity.js';
import { buildOrgForest, type PublicOrgNode } from './public-org-chart.js';

/**
 * GET /org-chart — the organisational structure as a forest of published
 * positions, each with the names of the published members holding it (when
 * the position shows holders). Cached under `org_chart`, which every
 * admin/org-positions write and every admin/members write purges.
 */
@Controller('org-chart')
@SkipThrottle()
export class OrgChartController {
  constructor(
    @InjectRepository(OrgPosition)
    private readonly positions: Repository<OrgPosition>,
    @InjectRepository(BodyMember)
    private readonly members: Repository<BodyMember>,
  ) {}

  @Public()
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTags('org_chart')
  @CacheKeyParams()
  async chart(): Promise<{ data: PublicOrgNode[] }> {
    const [positions, members] = await Promise.all([
      this.positions.find({
        where: { isPublished: true },
        order: { sortOrder: 'ASC', id: 'ASC' },
      }),
      // Nov 2026 review: a member of an unpublished body is hidden everywhere
      // else on the site, so here too.
      this.members.find({
        where: { isPublished: true, orgPositionId: Not(IsNull()), body: { isPublished: true } },
        order: { sortOrder: 'ASC', id: 'ASC' },
      }),
    ]);
    return { data: buildOrgForest(positions, members) };
  }
}
