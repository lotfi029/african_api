import { Controller, Get, Inject, Param, Query, Req, UseInterceptors } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { verifyPreviewToken } from '../auth/preview-token.util.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import type { RequestContext } from '../common/request-context.js';
import { MarkdownService } from '../common/markdown/markdown.service.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { readPageLimit, readString } from '../common/query/list-params.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BeneficiaryPostAttachment } from '../database/entities/beneficiary-post-attachment.entity.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { BeneficiaryCardsService } from './beneficiary-cards.service.js';
import {
  toPublicBeneficiaryAttachment,
  toPublicBeneficiaryPost,
  type PublicBeneficiaryAttachment,
  type PublicBeneficiaryCard,
  type PublicBeneficiaryNeighbour,
  type PublicBeneficiaryPost,
} from './public-beneficiary.js';

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 48;

/**
 * Public read side of `beneficiaries-admin.controller.ts` (docs/41 §3.7).
 * B1-1: skips the global throttle, same reasoning as the news controller.
 *
 * Ordering is `published_on DESC, id DESC` everywhere — the list, and the
 * `prev`/`next` neighbours — so two posts published on the same day are
 * neither skipped nor repeated while paging.
 */
@Controller('beneficiaries')
@SkipThrottle()
export class BeneficiariesPublicController {
  constructor(
    @InjectRepository(BeneficiaryPost) private readonly repo: Repository<BeneficiaryPost>,
    @InjectRepository(BeneficiaryPostAttachment) private readonly attachmentRepo: Repository<BeneficiaryPostAttachment>,
    private readonly cards: BeneficiaryCardsService,
    private readonly markdown: MarkdownService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @ApiQuery({ name: 'itemLang', required: false, type: String, description: "Only posts linked to this language code (ha/am/sw/…) — not the UI locale." })
  @Public()
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTags('beneficiaries')
  @CacheKeyParams('page', 'limit', 'itemLang')
  async list(
    @Query() query: Record<string, unknown>,
    @Req() req: RequestContext,
  ): Promise<{ data: PublicBeneficiaryCard[]; total: number; page: number; limit: number }> {
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });

    // The frontend appends the UI locale as `?lang=` to every request, so the
    // content-language facet is `itemLang` only (see library-public.controller.ts).
    const itemLang = readString(query, 'itemLang');
    const where: { isPublished: true; languageCode?: string } = { isPublished: true };
    if (itemLang) where.languageCode = itemLang;

    if (beyondMaxOffset) {
      // Don't cache an empty page — see the news controller's identical branch.
      req.skipCacheWrite = true;
      return { data: [], total: await this.repo.count({ where }), page, limit };
    }

    const [posts, total] = await this.repo.findAndCount({
      where,
      order: { publishedOn: 'DESC', id: 'DESC' },
      relations: { coverAsset: true },
      skip: offset,
      take: limit,
    });
    return { data: await this.cards.cards(posts), total, page, limit };
  }

  /**
   * For `sitemap.xml` in the SSR server. Declared before `:slug` so the
   * literal path isn't read as a slug — and `slugs` is a reserved slug
   * (beneficiary-post.dto.ts) so no post can shadow it.
   */
  @Public()
  @Get('slugs')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('beneficiaries')
  @CacheKeyParams()
  async slugs(): Promise<{ slug: string; updatedAt: string }[]> {
    const rows = await this.repo.find({
      select: { slug: true, updatedAt: true },
      where: { isPublished: true },
      order: { publishedOn: 'DESC', id: 'DESC' },
    });
    return rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString() }));
  }

  @ApiQuery({ name: 'preview', required: false, type: String, description: 'FR-G-05: a token from GET /admin/preview-token, lets this show an unpublished row.' })
  @Public()
  @Get(':slug')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('beneficiaries')
  // `preview` bypasses the cache outright (cache.interceptor.ts), so the key
  // varies on nothing but the path.
  @CacheKeyParams()
  async bySlug(@Param('slug') slug: string, @Query() query: Record<string, unknown>): Promise<PublicBeneficiaryPost> {
    // B0-0: `author` is never joined on a public route.
    //
    // Fetched without the isPublished filter: an unpublished row is a 404
    // unless `?preview=` carries a token minted for this exact (collection, id).
    const post = await this.repo.findOne({ where: { slug }, relations: { coverAsset: true } });
    if (!post || !this.isVisible(post, query)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');

    const [[card], attachmentRows, prev, next] = await Promise.all([
      this.cards.cards([post]),
      this.attachmentRepo.find({ where: { postId: post.id }, relations: { asset: true }, order: { sortOrder: 'ASC', id: 'ASC' } }),
      this.neighbour(post, 'newer'),
      this.neighbour(post, 'older'),
    ]);

    const attachments = attachmentRows.map(toPublicBeneficiaryAttachment).filter((a): a is PublicBeneficiaryAttachment => a !== null);
    // D-08: Markdown is rendered and sanitised on read, never stored as HTML.
    return toPublicBeneficiaryPost(card, {
      bodyAr: this.markdown.render(post.bodyAr) || null,
      bodyEn: post.bodyEn ? this.markdown.render(post.bodyEn) : null,
      attachments,
      prev,
      next,
    });
  }

  /** The next-newer (`prev`) or next-older (`next`) *published* post, by `(published_on, id)`. */
  private async neighbour(post: BeneficiaryPost, direction: 'newer' | 'older'): Promise<PublicBeneficiaryNeighbour | null> {
    const newer = direction === 'newer';
    const row = await this.repo
      .createQueryBuilder('p')
      .select(['p.slug', 'p.titleAr', 'p.titleEn'])
      .where('p.isPublished = true')
      .andWhere(
        newer
          ? '(p.publishedOn > :d OR (p.publishedOn = :d AND p.id > :id))'
          : '(p.publishedOn < :d OR (p.publishedOn = :d AND p.id < :id))',
        { d: post.publishedOn, id: post.id },
      )
      .orderBy('p.publishedOn', newer ? 'ASC' : 'DESC')
      .addOrderBy('p.id', newer ? 'ASC' : 'DESC')
      .limit(1)
      .getOne();
    return row ? { slug: row.slug, titleAr: row.titleAr, titleEn: row.titleEn } : null;
  }

  private isVisible(post: BeneficiaryPost, query: Record<string, unknown>): boolean {
    if (post.isPublished) return true;
    const token = readString(query, 'preview');
    return !!token && verifyPreviewToken(this.env.APP_ENCRYPTION_KEY, 'beneficiary_posts', post.id, token);
  }
}
