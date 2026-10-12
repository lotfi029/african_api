import { Body, Controller, Param, Patch, Post, Req } from '@nestjs/common';
import { CrudController, isHousekeepingPatch } from '../common/crud/crud.factory.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import type { RequestContext } from '../common/request-context.js';
import { CreateMeetingDto, UpdateMeetingDto, createMeetingSchema, updateMeetingSchema } from './dto/meeting.dto.js';

const BaseMeetingsController = CrudController<Meeting>({
  path: 'admin/meetings',
  entity: Meeting,
  createDto: createMeetingSchema,
  updateDto: updateMeetingSchema,
  // No sort_order column (12-database.md §3.6) — the list orders by held_on.
  publishable: true,
  searchable: ['titleAr', 'titleEn', 'summaryAr', 'summaryEn'],
  listOmit: ['resolutionsAr', 'resolutionsEn'],
  extraPurgeTags: ['governance', 'home'], // 4.2: this collection's counts are on /home now
  label: (m) => m.titleAr,
});

/**
 * `ck_meeting_quorum` (`attendees_count <= total_members OR total_members =
 * 0`) is enforced by the database either way; checked here first so a
 * violation comes back as a normal VALIDATION_FAILED instead of the global
 * filter's generic 500 for an unrecognised MySQL error code.
 */
@Controller('admin/meetings')
export class MeetingsController extends BaseMeetingsController {
  @Post()
  override async create(@Body() dto: CreateMeetingDto, @Req() req: RequestContext): Promise<Meeting> {
    this.checkQuorum(dto.attendeesCount, dto.totalMembers);
    return super.create(dto, req);
  }

  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdateMeetingDto, @Req() req: RequestContext): Promise<Meeting> {
    const current = await this.findOrNotFound(id);
    // Doc 49: a sort/unpublish-only PATCH is never blocked by a content rule.
    if (!isHousekeepingPatch(dto as Record<string, unknown>)) this.checkQuorum(dto.attendeesCount ?? current.attendeesCount, dto.totalMembers ?? current.totalMembers);
    return super.update(id, dto, req);
  }

  private checkQuorum(attendeesCount: number | undefined, totalMembers: number | undefined): void {
    const attendees = attendeesCount ?? 0;
    const total = totalMembers ?? 0;
    if (total !== 0 && attendees > total) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'attendeesCount cannot exceed totalMembers');
    }
  }
}
