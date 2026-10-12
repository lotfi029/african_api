import { Body, Controller, Param, Patch, Post as HttpPost, Req } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CrudController, isHousekeepingPatch } from '../common/crud/crud.factory.js';
import { CacheService } from '../cache/cache.service.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BeneficiaryPostAttachment } from '../database/entities/beneficiary-post-attachment.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { generateUniqueSlug } from '../common/text/slugify.js';
import type { RequestContext } from '../common/request-context.js';
import { isBlank, publishBlocked } from './publish-rule.js';
import {
  CreateBeneficiaryPostDto,
  UpdateBeneficiaryPostDto,
  PublishBeneficiaryPostDto,
  RESERVED_SLUGS,
  createBeneficiaryPostSchema,
  updateBeneficiaryPostSchema,
} from './dto/beneficiary-post.dto.js';

const BaseBeneficiariesController = CrudController<BeneficiaryPost>({
  path: 'admin/beneficiaries',
  entity: BeneficiaryPost,
  createDto: createBeneficiaryPostSchema,
  updateDto: updateBeneficiaryPostSchema,
  publishable: true, // newest first by published_on on the public side; not sortable
  // `bodyAr` too: most excerpts are left empty and only derived when a page
  // is served, so a search over the stored excerpt alone would miss them.
  searchable: ['titleAr', 'titleEn', 'personNameAr', 'personNameEn', 'excerptAr', 'bodyAr'],
  // Still searchable: the WHERE reads the column, only the SELECT drops it.
  listOmit: ['bodyAr', 'bodyEn'],
  // `'beneficiaries'` is the tag the public routes are served under; `'home'`
  // because /home carries a teaser of the latest posts.
  extraPurgeTags: ['beneficiaries', 'home'],
  label: (p) => p.titleAr,
  redirectFrom: (p) => (p.slug ? `/beneficiaries/${p.slug}` : null),
  // No `publishRules`: "a body or at least one attachment" needs a database
  // count, and the kernel's rules are synchronous. It lives in
  // `assertPublishable` below, called from create/update/publish — the kernel
  // also never runs publishRules on create.
});

/**
 * Admin CRUD for beneficiary posts (docs/41 §3.5). Only editors and admins
 * write these — there is no public submission — so validation here is about
 * referential sanity, not abuse. Attachments have their own sub-resource
 * (`beneficiary-attachments.controller.ts`).
 */
@Controller('admin/beneficiaries')
export class BeneficiariesAdminController extends BaseBeneficiariesController {
  constructor(
    @InjectRepository(BeneficiaryPost) repo: Repository<BeneficiaryPost>,
    cache: CacheService,
    @InjectDataSource() dataSource: DataSource,
    @InjectRepository(BeneficiaryPostAttachment) private readonly attachmentRepo: Repository<BeneficiaryPostAttachment>,
  ) {
    super(repo, cache, dataSource);
  }

  @HttpPost()
  override async create(@Body() dto: CreateBeneficiaryPostDto, @Req() req: RequestContext): Promise<BeneficiaryPost> {
    await this.validateRefs(dto);
    if (dto.isPublished && isBlank(dto.bodyAr)) {
      // A brand-new post has no attachments yet, so the body is all it has.
      throw publishBlocked();
    }
    let slug = await generateUniqueSlug(this.repo, dto.titleEn, dto.titleAr, `beneficiary-${Date.now()}`);
    if (RESERVED_SLUGS.includes(slug)) slug = `${slug}-${Date.now()}`;
    return super.create({ ...dto, slug, createdBy: req.user!.id } as unknown as CreateBeneficiaryPostDto, req);
  }

  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdateBeneficiaryPostDto, @Req() req: RequestContext): Promise<BeneficiaryPost> {
    await this.validateRefs(dto);
    if (dto.slug) {
      const existing = await this.repo.findOne({ where: { slug: dto.slug } });
      if (existing && existing.id !== id) throw new ProblemException(409, ErrorCode.SLUG_TAKEN, 'That slug is already in use');
    }
    const current = await this.findOrNotFound(id);
    const willBePublished = dto.isPublished ?? current.isPublished;
    // Doc 49: a sort-only PATCH is never blocked by the content rule.
    if (willBePublished && !isHousekeepingPatch(dto as Record<string, unknown>)) {
      await this.assertPublishable(id, dto.bodyAr !== undefined ? dto.bodyAr : current.bodyAr);
    }
    return super.update(id, dto, req);
  }

  @Patch(':id/publish')
  override async publish(@Param('id') id: string, @Body() dto: PublishBeneficiaryPostDto, @Req() req: RequestContext): Promise<BeneficiaryPost> {
    const current = await this.findOrNotFound(id);
    // Same default as the kernel: a missing `isPublished` means "publish".
    if (dto.isPublished ?? true) {
      await this.assertPublishable(id, current.bodyAr);
    }
    return super.publish(id, dto, req);
  }

  /**
   * "Body or at least one attachment" (docs/41 §3.5): a post with neither has
   * nothing to show on its page. Counts attachment rows, so it cannot be a
   * synchronous kernel `publishRules` callback.
   */
  private async assertPublishable(id: string, bodyAr: string | null | undefined): Promise<void> {
    if (!isBlank(bodyAr)) return;
    const attachments = await this.attachmentRepo.count({ where: { postId: id } });
    if (attachments === 0) throw publishBlocked();
  }

  /** Turns a bad language code / cover reference into a 4xx instead of a foreign-key 500. */
  private async validateRefs(dto: { languageCode?: string | null; coverAssetId?: string | null }): Promise<void> {
    if (dto.languageCode) {
      const rows: unknown[] = await this.dataSource.query('SELECT 1 FROM languages WHERE code = ? LIMIT 1', [dto.languageCode]);
      if (rows.length === 0) {
        throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'Unknown language code', { field: 'languageCode' });
      }
    }
    if (dto.coverAssetId) {
      const rows: { kind: string }[] = await this.dataSource.query('SELECT kind FROM media_assets WHERE id = ? LIMIT 1', [dto.coverAssetId]);
      if (rows.length === 0) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Cover file not found', { field: 'coverAssetId' });
      if (rows[0].kind !== 'image') {
        throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'The cover must be an image', { field: 'coverAssetId' });
      }
    }
  }
}
