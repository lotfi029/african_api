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
import { Post } from '../database/entities/post.entity.js';
import { toPublicPost, type PublicPost } from './public-post.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 48;

/**
 * Public read side of `admin/posts.controller.ts` — the table is `posts`,
 * the public surface is "news" (11-architecture.md §3). B1-1: skips the
 * global throttle, same reasoning as library-public.controller.ts.
 */
@Controller('news')
@SkipThrottle()
export class NewsController {
  constructor(
    @InjectRepository(Post) private readonly repo: Repository<Post>,
    private readonly markdown: MarkdownService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // B3-1: same whole-object @Query() gap as library-public.controller.ts —
  // page/limit were entirely undocumented.
  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @Public()
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTags('news')
  @CacheKeyParams('page', 'limit')
  async list(@Query() query: Record<string, unknown>, @Req() req: RequestContext) {
    // H1: clamp the computed offset, not just the page number — see
    // list-params.ts.
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    if (beyondMaxOffset) {
      // 30-backend-finishing-prompt.md §2.3: don't cache an empty page —
      // an absurd `?page=` value would otherwise mint one entry per value
      // an anonymous, unthrottled caller sends.
      req.skipCacheWrite = true;
      // §2.5 (task 5): report the real total rather than 0 — see
      // audit.controller.ts's identical comment.
      const total = await this.repo.count({ where: { isPublished: true } });
      return { data: [], total, page, limit };
    }

    const [data, total] = await this.repo.findAndCount({
      where: { isPublished: true },
      order: { publishedOn: 'DESC' },
      relations: { coverAsset: true },
      skip: offset,
      take: limit,
    });
    return { data: data.map(toPublicPost), total, page, limit };
  }

  @ApiQuery({ name: 'preview', required: false, type: String, description: 'FR-G-05: a token from GET /admin/preview-token, lets this show an unpublished row.' })
  @Public()
  @Get(':slug')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('news')
  // 30-backend-finishing-prompt.md §2.3: `preview` is handled entirely
  // above CacheInterceptor's key-building (it bypasses the cache outright
  // — see cache.interceptor.ts's own comment), so this route's cache key
  // varies on nothing but the path (the slug).
  @CacheKeyParams()
  async bySlug(@Param('slug') slug: string, @Query() query: Record<string, unknown>): Promise<PublicPost> {
    // B0-0: `author` must never be joined on a public route — the joined
    // `User` (including passwordHash, before that column was `select:
    // false`) was being serialized wholesale into this anonymous, cached
    // response. Nothing here reads it; do not add it back.
    //
    // 7.8/FR-G-05: fetched without the isPublished filter — an unpublished
    // row is a 404 unless `?preview=` carries a token minted for this exact
    // (collection, id), checked below. CacheInterceptor already refuses to
    // read or write the cache at all when `?preview=` is present (see the
    // comment there), so this branch can never leak into what an anonymous
    // visitor's plain request reads back.
    const post = await this.repo.findOne({ where: { slug }, relations: { coverAsset: true } });
    if (!post || !this.isVisible(post, query)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');

    // D-08: Markdown is rendered and sanitised on read, never stored as HTML.
    post.bodyAr = this.markdown.render(post.bodyAr);
    post.bodyEn = post.bodyEn ? this.markdown.render(post.bodyEn) : null;
    return toPublicPost(post);
  }

  private isVisible(post: Post, query: Record<string, unknown>): boolean {
    if (post.isPublished) return true;
    const token = readString(query, 'preview');
    return !!token && verifyPreviewToken(this.env.APP_ENCRYPTION_KEY, 'posts', post.id, token);
  }
}
