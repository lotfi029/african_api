import { Controller, Get, Inject, Param, Query, Req, UseInterceptors } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiProperty, ApiQuery, ApiSchema } from '@nestjs/swagger';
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
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { Partner } from '../database/entities/partner.entity.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import {
  PublicPartnerDetailSchema,
  PublicPartnerSchema,
  toPublicPartner,
  toPublicPartnerDetail,
  type PublicPartner,
  type PublicPartnerDetail,
} from '../home/public-home.js';
import { PARTNER_SLUG_RE } from './dto/partner.dto.js';

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 48;
const MAX_SITEMAP_SLUGS = 5000;
const SLUG_MAX = 191;

interface PartnersPage {
  /** The partners page intro from site settings, as sanitised HTML (collapses to `intro`). */
  introAr: string | null;
  introEn: string | null;
  data: PublicPartner[];
  total: number;
  page: number;
  limit: number;
}

@ApiSchema({ name: 'PublicPartnersPage' })
class PublicPartnersPageSchema implements PartnersPage {
  @ApiProperty({ type: String, nullable: true, description: 'Sanitised HTML rendered from Markdown (site settings).' })
  introAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  introEn: string | null;
  @ApiProperty({ type: [PublicPartnerSchema] })
  data: PublicPartner[];
  @ApiProperty()
  total: number;
  @ApiProperty()
  page: number;
  @ApiProperty()
  limit: number;
}

@ApiSchema({ name: 'PublicPartnerSlug' })
class PublicPartnerSlugSchema {
  @ApiProperty()
  slug: string;
  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

/**
 * Doc 51 §3.4: the partners page and each partner's own page. Placement
 * (§3.1): the list is published + `show_on_page`, by `sort_order`; a
 * published partner's detail page is reachable whatever its flags (useful
 * for links from news); an unpublished one only with a preview token.
 * Skips the global throttle, same reasoning as news.controller.ts.
 */
@Controller('partners')
@SkipThrottle()
export class PartnersPublicController {
  constructor(
    @InjectRepository(Partner) private readonly repo: Repository<Partner>,
    @InjectRepository(SiteSettings) private readonly settingsRepo: Repository<SiteSettings>,
    private readonly markdown: MarkdownService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String, description: `Default ${DEFAULT_LIMIT}, at most ${MAX_LIMIT}.` })
  @ApiOkResponse({ type: PublicPartnersPageSchema })
  @Public()
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTags('partners')
  @CacheKeyParams('page', 'limit')
  async list(@Query() query: Record<string, unknown>, @Req() req: RequestContext): Promise<PartnersPage> {
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    const where = { isPublished: true, showOnPage: true };
    const settings = await this.settingsRepo.findOne({ where: { id: '1' } });
    const intro = {
      introAr: settings?.partnersPageIntroAr?.trim() ? this.markdown.render(settings.partnersPageIntroAr) : null,
      introEn: settings?.partnersPageIntroEn?.trim() ? this.markdown.render(settings.partnersPageIntroEn) : null,
    };
    if (beyondMaxOffset) {
      // 30-backend-finishing-prompt.md §2.3: don't cache an empty page.
      req.skipCacheWrite = true;
      return { ...intro, data: [], total: await this.repo.count({ where }), page, limit };
    }
    // Migration 024: listed group by group (the enum's own order —
    // implementation, supporter, award), each in the editor's order, so a
    // page of results always arrives with its groups already contiguous.
    const [data, total] = await this.repo.findAndCount({
      where,
      order: { type: 'ASC', sortOrder: 'ASC', id: 'ASC' },
      relations: { logoAsset: true },
      skip: offset,
      take: limit,
    });
    return { ...intro, data: data.map(toPublicPartner), total, page, limit };
  }

  /**
   * Every published partner's page, for the web's /sitemap.xml — whatever
   * its placement flags, since each page is reachable. Declared before
   * `:slug` so it isn't read as a slug (`slugs` is also reserved:
   * RESERVED_PARTNER_SLUGS).
   */
  @ApiOkResponse({ type: [PublicPartnerSlugSchema] })
  @Public()
  @Get('slugs')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('partners')
  @CacheKeyParams()
  async slugs(): Promise<{ slug: string; updatedAt: Date }[]> {
    const rows = await this.repo.find({
      select: { id: true, slug: true, updatedAt: true },
      where: { isPublished: true },
      order: { sortOrder: 'ASC', id: 'ASC' },
      take: MAX_SITEMAP_SLUGS,
    });
    return rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt }));
  }

  @ApiQuery({ name: 'preview', required: false, type: String, description: 'FR-G-05: a token from GET /admin/preview-token?collection=partners, lets this show an unpublished partner.' })
  @ApiOkResponse({ type: PublicPartnerDetailSchema })
  @ApiNotFoundResponse({ description: 'Unknown or malformed slug, or the partner is unpublished.' })
  @Public()
  @Get(':slug')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('partners')
  // `preview` bypasses the cache before the key is built (see
  // news.controller.ts's bySlug), so the key varies on the path alone.
  @CacheKeyParams()
  async bySlug(@Param('slug') slug: string, @Query() query: Record<string, unknown>): Promise<PublicPartnerDetail> {
    if (slug.length > SLUG_MAX || !PARTNER_SLUG_RE.test(slug)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    const partner = await this.repo.findOne({ where: { slug }, relations: { logoAsset: true } });
    if (!partner || !this.isVisible(partner, query)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    const [prev, next] = await Promise.all([this.neighbour(partner, 'prev'), this.neighbour(partner, 'next')]);
    return toPublicPartnerDetail(partner, (md) => this.markdown.render(md), prev, next);
  }

  private isVisible(partner: Partner, query: Record<string, unknown>): boolean {
    if (partner.isPublished) return true;
    const token = readString(query, 'preview');
    return !!token && verifyPreviewToken(this.env.APP_ENCRYPTION_KEY, 'partners', partner.id, token);
  }

  /**
   * The adjacent partner in the partners page's own order (`sort_order,
   * id` among published + show_on_page). A partner that isn't on the page
   * (a draft in preview, or show_on_page off) has no place in that order,
   * so no neighbours.
   */
  private async neighbour(partner: Partner, direction: 'prev' | 'next'): Promise<Partner | null> {
    if (!partner.isPublished || !partner.showOnPage) return null;
    const cmp = direction === 'prev' ? '<' : '>';
    const sort = direction === 'prev' ? 'DESC' : 'ASC';
    return this.repo
      .createQueryBuilder('p')
      .select(['p.id', 'p.slug', 'p.nameAr', 'p.nameEn'])
      .where('p.isPublished = true')
      .andWhere('p.showOnPage = true')
      .andWhere(`(p.sortOrder ${cmp} :sort OR (p.sortOrder = :sort AND p.id ${cmp} CAST(:id AS UNSIGNED)))`, { sort: partner.sortOrder, id: partner.id })
      .orderBy('p.sortOrder', sort)
      .addOrderBy('p.id', sort)
      .limit(1)
      .getOne();
  }
}
