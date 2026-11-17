import { randomUUID } from 'node:crypto';
import { Body, Controller, HttpCode, Param, Patch, Post as HttpPost, Req } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, type EntityManager } from 'typeorm';
import { CacheService } from '../cache/cache.service.js';
import { MediaService } from '../media/media.service.js';
import { CrudController, assertAltTextReady } from '../common/crud/crud.factory.js';
import { batchSortUpdate } from '../common/crud/batch-sort-update.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { generateUniqueSlug, slugBase } from '../common/text/slugify.js';
import type { RequestContext } from '../common/request-context.js';
import { Partner } from '../database/entities/partner.entity.js';
import {
  CreatePartnerDto,
  PartnerHomeOrderDto,
  RESERVED_PARTNER_SLUGS,
  UpdatePartnerDto,
  createPartnerSchema,
  updatePartnerSchema,
} from './dto/partner.dto.js';

/**
 * Doc 51 §3.3: a published partner needs a name; one shown on the landing
 * page also needs a logo (D5 — a logo-less card looks broken there). The
 * logo's alt text is enforced by the kernel's assertAltTextReady.
 */
function assertPublishable(p: Partner): void {
  if (!p.nameAr?.trim()) {
    throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'A name is required before publishing', { field: 'nameAr' });
  }
  if (p.showOnHome !== false && !p.logoAssetId) {
    throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'A logo is required to show a partner on the landing page', {
      field: 'logoAssetId',
    });
  }
}

const BasePartnersController = CrudController<Partner>({
  path: 'admin/partners',
  entity: Partner,
  createDto: createPartnerSchema,
  updateDto: updatePartnerSchema,
  publishable: true,
  sortable: true,
  searchable: ['nameAr', 'nameEn', 'slug'],
  listOmit: ['bodyAr', 'bodyEn'],
  // AFRICA-FIX 1.2b: the admin screen asks for limit=200.
  maxPageSize: 200,
  // 'partners': the public partners routes (partners-public.controller.ts).
  extraPurgeTags: ['home', 'partners'],
  label: (p) => p.nameAr,
  publishRules: assertPublishable,
  // Partners are created published by default (the column defaults to 1), so
  // the rule runs on create too — `update` is covered by the kernel's own
  // I-4 publishRules call.
  validate: (p, _dto, ctx) => {
    if (ctx.isCreate && p.isPublished !== false) assertPublishable(p);
  },
});

/**
 * Doc 51 §3.3: the kernel's CRUD plus a generated slug and the landing
 * page's own order. `sort_order` (the kernel's `POST /reorder`) orders the
 * partners page; `home_sort_order` (`POST /home-order`) orders /home.
 */
/**
 * Library & partners redesign: a new or replaced logo must pass the hard
 * logo rules (logo-check.ts — file size, dimensions, ratio). Only checked
 * when the logo changes, so partners saved before the rules keep saving.
 */
async function assertLogoAcceptable(media: MediaService, logoAssetId: string | null | undefined): Promise<void> {
  if (!logoAssetId) return;
  const report = await media.logoReport(logoAssetId);
  if (report.canSave) return;
  const failed = report.checks.filter((c) => c.status === 'fail').map((c) => c.key);
  throw new ProblemException(422, ErrorCode.VALIDATION_FAILED, `The logo does not meet the logo rules: ${failed.join(', ')}`, {
    field: 'logoAssetId',
  });
}

@Controller('admin/partners')
export class PartnersController extends BasePartnersController {
  constructor(
    @InjectRepository(Partner) repo: Repository<Partner>,
    cache: CacheService,
    @InjectDataSource() dataSource: DataSource,
    private readonly media: MediaService,
  ) {
    super(repo, cache, dataSource);
  }

  /**
   * The slug comes from the English name only. With none, the partner
   * gets `partner-<id>` — the same placeholder migration 015 gives existing
   * rows — set in the same transaction as the insert. The Arabic name is
   * never used: slugify.ts doesn't transliterate, so it would keep only
   * stray digits (`شريك 3` → `3`).
   */
  @HttpPost()
  override async create(@Body() input: CreatePartnerDto, @Req() req: RequestContext): Promise<Partner> {
    // AFRICA-FIX 1.2g: a client that predates doc 51 (african_web@79dc2ad,
    // live until the doc 52 web is redeployed) never sends `showOnHome`.
    // The column defaults to 1, and D5 then refuses a published partner with
    // no logo, so every logo-less create from that form would be a 409.
    // When the flag is omitted it follows the logo: on the landing page only
    // if there is one. The doc 52 form always sends it.
    const dto = (input.showOnHome === undefined ? { ...input, showOnHome: Boolean(input.logoAssetId) } : input) as CreatePartnerDto;
    await assertLogoAcceptable(this.media, dto.logoAssetId);
    if (slugBase(dto.nameEn, null)) {
      const slug = await generateUniqueSlug(this.repo, dto.nameEn, null, '', RESERVED_PARTNER_SLUGS, 191);
      return super.create({ ...dto, slug } as unknown as CreatePartnerDto, req);
    }

    // Same steps as the kernel's create(), with the save wrapped so the id is known.
    await assertAltTextReady(this.dataSource, dto as unknown as Record<string, unknown>);
    const entity = this.repo.create({ ...dto, slug: `tmp-${randomUUID()}` } as unknown as Partner);
    if (entity.isPublished !== false) assertPublishable(entity);
    const saved = await this.dataSource.transaction(async (manager) => {
      const row = await manager.save(Partner, entity);
      row.slug = await freeSlug(manager, `partner-${row.id}`, row.id);
      return manager.save(Partner, row);
    });
    this.purge();
    req.auditContext = {
      action: 'create',
      entityType: this.entityType,
      entityId: saved.id,
      entityLabel: saved.nameAr,
      after: saved,
    };
    return saved;
  }

  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdatePartnerDto, @Req() req: RequestContext): Promise<Partner> {
    if (dto.slug) {
      const existing = await this.repo.findOne({ where: { slug: dto.slug } });
      if (existing && existing.id !== id) {
        throw new ProblemException(409, ErrorCode.SLUG_TAKEN, 'That slug is already in use');
      }
    }
    if (dto.logoAssetId) {
      const current = await this.findOrNotFound(id);
      if (current.logoAssetId !== dto.logoAssetId) await assertLogoAcceptable(this.media, dto.logoAssetId);
    }
    return super.update(id, dto, req);
  }

  /**
   * Doc 51 §3.3: the landing page's order, first to last — rewrites
   * `home_sort_order` to 0..n-1 in one transaction. `POST`, like the
   * kernel's `/reorder`: a `PATCH /home-order` would be swallowed by
   * `PATCH /:id` (crud.factory.ts, above `reorderBodySchema`). Any
   * signed-in role, like the rest of this collection's writes; CSRF is
   * checked globally.
   */
  @HttpPost('home-order')
  @HttpCode(200)
  async homeOrder(@Body() dto: PartnerHomeOrderDto, @Req() req: RequestContext): Promise<{ reordered: number }> {
    const found = await this.repo.count({ where: dto.ids.map((id) => ({ id })) });
    if (found !== dto.ids.length) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'Unknown partner id in ids');
    }
    await this.dataSource.transaction((manager) =>
      batchSortUpdate(manager, Partner, 'homeSortOrder', dto.ids.map((id, index) => ({ id, sortOrder: index }))),
    );
    this.purge();
    req.auditContext = {
      action: 'update',
      entityType: this.entityType,
      entityLabel: `home order (${dto.ids.length} items)`,
      after: dto.ids,
    };
    return { reordered: dto.ids.length };
  }
}

/** `base`, or `base-2`, `base-3`, … — whichever no other partner holds. */
async function freeSlug(manager: EntityManager, base: string, selfId: string): Promise<string> {
  let candidate = base;
  for (let i = 2; ; i++) {
    // eslint-disable-next-line no-await-in-loop -- sequential by design: each check depends on the last candidate
    const holder = await manager.findOne(Partner, { where: { slug: candidate }, select: { id: true } });
    if (!holder || holder.id === selfId) return candidate;
    candidate = `${base}-${i}`;
  }
}
