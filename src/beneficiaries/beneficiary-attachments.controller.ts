import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BeneficiaryPostAttachment } from '../database/entities/beneficiary-post-attachment.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { assertAltTextReady } from '../common/crud/crud.factory.js';
import type { RequestContext } from '../common/request-context.js';
import { isBlank, lastAttachmentBlocked } from './publish-rule.js';
import {
  CreateBeneficiaryAttachmentDto,
  UpdateBeneficiaryAttachmentDto,
  ReorderBeneficiaryAttachmentsDto,
} from './dto/beneficiary-attachment.dto.js';

/** docs/41 §3.5: enough for a handful of screenshots plus a scanned letter or two, small enough to keep the post page sane. */
export const MAX_ATTACHMENTS_PER_POST = 20;

const ENTITY_TYPE = 'beneficiary_post_attachments';

/**
 * A beneficiary post's attachments (docs/41 §3.5) — hand-written like
 * `meetings/meeting-attachments.controller.ts`, but with the caption-edit and
 * reorder routes that one doesn't have.
 *
 * Every route resolves the post first and addresses attachment rows by
 * `{ id, postId }`, so an id belonging to another post is a 404, never a
 * silent cross-post edit. Detaching removes the row only — the file stays in
 * the media library — so it is open to editors as well as admins.
 *
 * Every write purges both `beneficiaries` and `home`: the home teaser falls
 * back to the newest posts when none is featured, and a card's cover falls
 * back to the first image attachment, so attachments can change /home even
 * for a post that isn't featured.
 */
@Controller('admin/beneficiaries/:postId/attachments')
@ApiCookieAuth()
export class BeneficiaryAttachmentsController {
  constructor(
    @InjectRepository(BeneficiaryPostAttachment) private readonly repo: Repository<BeneficiaryPostAttachment>,
    @InjectRepository(BeneficiaryPost) private readonly postRepo: Repository<BeneficiaryPost>,
    private readonly cache: CacheService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    declarePurger('beneficiaries', 'home');
  }

  @Get()
  async list(@Param('postId') postId: string): Promise<BeneficiaryPostAttachment[]> {
    await this.requirePost(postId);
    return this.repo.find({ where: { postId }, relations: { asset: true }, order: { sortOrder: 'ASC', id: 'ASC' } });
  }

  @Post()
  async create(
    @Param('postId') postId: string,
    @Body() dto: CreateBeneficiaryAttachmentDto,
    @Req() req: RequestContext,
  ): Promise<BeneficiaryPostAttachment> {
    await this.requirePost(postId);

    // assertAltTextReady skips ids it can't find, and the insert would then
    // fail on the foreign key with a 500 — so a missing file is a 404 here.
    const assets: unknown[] = await this.dataSource.query('SELECT 1 FROM media_assets WHERE id = ? LIMIT 1', [dto.assetId]);
    if (assets.length === 0) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'File not found', { field: 'assetId' });
    await assertAltTextReady(this.dataSource, dto as object as Record<string, unknown>);

    if (await this.repo.exists({ where: { postId, assetId: dto.assetId } })) {
      throw new ProblemException(409, ErrorCode.ATTACHMENT_EXISTS, 'This file is already attached to the post', { field: 'assetId' });
    }
    const existing = await this.repo.count({ where: { postId } });
    if (existing >= MAX_ATTACHMENTS_PER_POST) {
      throw new ProblemException(409, ErrorCode.ATTACHMENT_LIMIT, `A post can have at most ${MAX_ATTACHMENTS_PER_POST} attachments`, {
        field: 'assetId',
      });
    }

    const last = await this.repo
      .createQueryBuilder('a')
      .select('MAX(a.sortOrder)', 'max')
      .where('a.postId = :postId', { postId })
      .getRawOne<{ max: number | null }>();
    const sortOrder = (last?.max ?? -1) + 1;

    const saved = await this.repo.save(this.repo.create({ postId, ...dto, sortOrder }));
    this.purge();
    req.auditContext = {
      action: 'create',
      entityType: ENTITY_TYPE,
      entityId: saved.id,
      entityLabel: saved.captionAr ?? `attachment ${saved.id}`,
      after: saved,
    };
    return saved;
  }

  // `reorder` is POST like the CRUD kernel's (C4) — and declared before the
  // `:id` routes so the literal path is never read as an id.
  @Post('reorder')
  async reorder(
    @Param('postId') postId: string,
    @Body() dto: ReorderBeneficiaryAttachmentsDto,
    @Req() req: RequestContext,
  ): Promise<{ reordered: number }> {
    await this.requirePost(postId);
    const ids = [...new Set(dto.map((item) => item.id))];
    const owned = await this.repo.count({ where: { postId, id: In(ids) } });
    if (owned !== ids.length) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'Some attachments do not belong to this post');
    }
    await this.dataSource.transaction(async (manager) => {
      for (const item of dto) {
        await manager.update(BeneficiaryPostAttachment, { id: item.id, postId }, { sortOrder: item.sortOrder });
      }
    });
    this.purge();
    req.auditContext = {
      action: 'update',
      entityType: ENTITY_TYPE,
      entityLabel: `reorder (${dto.length} items)`,
      after: dto,
    };
    return { reordered: dto.length };
  }

  @Patch(':id')
  async update(
    @Param('postId') postId: string,
    @Param('id') id: string,
    @Body() dto: UpdateBeneficiaryAttachmentDto,
    @Req() req: RequestContext,
  ): Promise<BeneficiaryPostAttachment> {
    await this.requirePost(postId);
    const entity = await this.findOrNotFound(postId, id);
    const before = { ...entity };
    Object.assign(entity, dto);
    const saved = await this.repo.save(entity);
    this.purge();
    req.auditContext = {
      action: 'update',
      entityType: ENTITY_TYPE,
      entityId: id,
      entityLabel: saved.captionAr ?? `attachment ${id}`,
      before,
      after: saved,
    };
    return saved;
  }

  @Delete(':id')
  async remove(@Param('postId') postId: string, @Param('id') id: string, @Req() req: RequestContext): Promise<{ deleted: true }> {
    const post = await this.findPost(postId);
    const entity = await this.findOrNotFound(postId, id);
    // The "text or an attachment" publish rule (publish-rule.ts), seen from
    // this side: detaching the last attachment of a published post with no
    // text would leave a live page with nothing on it.
    if (post.isPublished && isBlank(post.bodyAr) && (await this.repo.count({ where: { postId } })) <= 1) {
      throw lastAttachmentBlocked();
    }
    await this.repo.remove(entity);
    this.purge();
    req.auditContext = {
      action: 'delete',
      entityType: ENTITY_TYPE,
      entityId: id,
      entityLabel: entity.captionAr ?? `attachment ${id}`,
      before: entity,
    };
    return { deleted: true };
  }

  private purge(): void {
    this.cache.purgeTag('beneficiaries');
    this.cache.purgeTag('home');
  }

  private async requirePost(postId: string): Promise<void> {
    await this.findPost(postId);
  }

  private async findPost(postId: string): Promise<BeneficiaryPost> {
    const post = await this.postRepo.findOne({ where: { id: postId } });
    if (!post) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Post not found');
    return post;
  }

  private async findOrNotFound(postId: string, id: string): Promise<BeneficiaryPostAttachment> {
    const entity = await this.repo.findOne({ where: { id, postId } });
    if (!entity) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Attachment not found');
    return entity;
  }
}
