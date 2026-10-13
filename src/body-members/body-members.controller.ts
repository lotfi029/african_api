import { Body, Controller, Param, Patch, Post as HttpPost, Req } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import type { RequestContext } from '../common/request-context.js';
import { CreateBodyMemberDto, UpdateBodyMemberDto, createBodyMemberSchema, updateBodyMemberSchema } from './dto/body-member.dto.js';

/**
 * Doc 49 §3.2: a published member needs a name and a job title. The DTO
 * already refuses blanks on write; this also catches a row that reached the
 * database some other way (seed, import) when someone publishes it. A photo
 * is optional (the web shows an initial avatar), and an attached one's alt
 * text is enforced by the kernel's assertAltTextReady. Doc 51 §2 (D4): still
 * optional now that every member has a profile page — the integrity report
 * lists members without a photo or a brief instead.
 */
function assertPublishable(m: BodyMember): void {
  for (const field of ['nameAr', 'roleAr'] as const) {
    if (!m[field]?.trim()) {
      throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'A name and a job title are required before publishing', { field });
    }
  }
}

/** "Nested under a body" (13-backend-build-plan.md P8) — `?bodyId=` filters for free via the kernel's automatic column filter. */
@Controller('admin/members')
export class BodyMembersController extends CrudController<BodyMember>({
  path: 'admin/members',
  entity: BodyMember,
  createDto: createBodyMemberSchema,
  updateDto: updateBodyMemberSchema,
  publishable: true,
  sortable: true,
  searchable: ['nameAr', 'nameEn', 'roleAr', 'roleEn'],
  // AFRICA-FIX 1.2b: the admin screen asks for limit=200.
  maxPageSize: 200,
  // 4.2: this collection's counts are on /home now. 018: `org_chart` — GET
  // /org-chart shows members' names under their position.
  extraPurgeTags: ['governance', 'home', 'org_chart'],
  label: (m) => m.nameAr,
  publishRules: assertPublishable,
  // Members are created published by default (the column defaults to 1), so
  // the rule has to run on create too — `update` is covered by the kernel's
  // own I-4 publishRules call.
  validate: (m, _dto, ctx) => {
    if (ctx.isCreate && m.isPublished !== false) assertPublishable(m);
  },
}) {
  // Overriding drops the kernel's route decorators — re-applied here (crud.factory.ts).
  @HttpPost()
  override async create(@Body() dto: CreateBodyMemberDto, @Req() req: RequestContext): Promise<BodyMember> {
    await this.validatePosition(dto.orgPositionId);
    return super.create(dto, req);
  }

  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdateBodyMemberDto, @Req() req: RequestContext): Promise<BodyMember> {
    await this.validatePosition(dto.orgPositionId);
    return super.update(id, dto, req);
  }

  /** 018: a bad org-chart position is a 400 naming the field, not a foreign-key 500. */
  private async validatePosition(orgPositionId: string | null | undefined): Promise<void> {
    if (!orgPositionId) return;
    const rows: unknown[] = await this.dataSource.query('SELECT 1 FROM org_positions WHERE id = ? LIMIT 1', [orgPositionId]);
    if (rows.length === 0) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'The org-chart position does not exist', { field: 'orgPositionId' });
    }
  }
}
