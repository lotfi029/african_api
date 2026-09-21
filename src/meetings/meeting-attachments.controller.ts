import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { MeetingAttachment } from '../database/entities/meeting-attachment.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { assertAltTextReady } from '../common/crud/crud.factory.js';
import type { RequestContext } from '../common/request-context.js';
import { CreateMeetingAttachmentDto } from './dto/meeting-attachment.dto.js';

/**
 * Meetings' attachments sub-resource (13-backend-build-plan.md P8) — plain
 * attach/detach, not built on the CRUD kernel: there's no publish, no
 * reorder-as-a-collection (sort_order exists but is set at create time), and
 * `uq_meeting_asset` means re-attaching the same file is a 409 the database
 * already gives for free.
 */
@Controller('admin/meetings/:meetingId/attachments')
@ApiCookieAuth()
export class MeetingAttachmentsController {
  constructor(
    @InjectRepository(MeetingAttachment) private readonly repo: Repository<MeetingAttachment>,
    private readonly cache: CacheService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    declarePurger('governance');
  }

  @Get()
  async list(@Param('meetingId') meetingId: string): Promise<MeetingAttachment[]> {
    return this.repo.find({ where: { meetingId }, order: { sortOrder: 'ASC' } });
  }

  @Post()
  async create(
    @Param('meetingId') meetingId: string,
    @Body() dto: CreateMeetingAttachmentDto,
    @Req() req: RequestContext,
  ): Promise<MeetingAttachment> {
    // I-1: this controller bypasses the CRUD kernel, so it needs the same
    // alt-text gate by hand — `assetId` matches the kernel's `*AssetId` check.
    await assertAltTextReady(this.dataSource, dto as object as Record<string, unknown>);
    const saved = await this.repo.save(this.repo.create({ meetingId, ...dto }));
    this.cache.purgeTag('governance');
    req.auditContext = {
      action: 'create',
      entityType: 'meeting_attachments',
      entityId: saved.id,
      entityLabel: saved.captionAr ?? `attachment ${saved.id}`,
      after: saved,
    };
    return saved;
  }

  // M4/5.1: this hand-written destructive endpoint bypasses the CRUD
  // kernel, so it needs the kernel's `deleteRoles` default (admin-only) by
  // hand too — without it, an editor could permanently delete a
  // board-meeting minutes attachment that the identical operation through
  // any kernel collection (`DELETE /admin/documents/:id`) would 403.
  @Roles('admin')
  @Delete(':id')
  async remove(@Param('meetingId') meetingId: string, @Param('id') id: string, @Req() req: RequestContext): Promise<{ deleted: true }> {
    const entity = await this.repo.findOne({ where: { id, meetingId } });
    if (!entity) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Attachment not found');
    await this.repo.remove(entity);
    this.cache.purgeTag('governance');
    req.auditContext = {
      action: 'delete',
      entityType: 'meeting_attachments',
      entityId: id,
      entityLabel: entity.captionAr ?? `attachment ${id}`,
      before: entity,
    };
    return { deleted: true };
  }
}
