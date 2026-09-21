import { Controller, Get, Inject, Param, Query, Req, UseInterceptors } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { verifyPreviewToken } from '../auth/preview-token.util.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { normalizeAr } from '../common/text/normalize-ar.js';
import { readPageLimit, readString } from '../common/query/list-params.js';
import type { RequestContext } from '../common/request-context.js';
import { LibraryItem, type LibraryItemType } from '../database/entities/library-item.entity.js';
import { toPublicLibraryItem, type PublicLibraryItem } from './public-library-item.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';

const LIBRARY_TYPES: LibraryItemType[] = ['audio', 'video', 'podcast', 'image'];
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 48;
const MIN_SEARCH_TERM_LENGTH = 3; // matches innodb_ft_min_token_size (D-09)

/**
 * C7.5: the DB enum (and this API) is singular; the prototype's own page is
 * `library/podcasts` (plural). Accept both rather than forcing a frontend
 * URL change — the public URLs, and the redirects I-7 now writes, follow
 * the prototype's existing links, not the enum's spelling.
 */
const PLURAL_TO_SINGULAR: Record<string, LibraryItemType> = {
  audios: 'audio',
  videos: 'video',
  podcasts: 'podcast',
  images: 'image',
};

/**
 * The public read side of the library (13-backend-build-plan.md P9) —
 * `admin/library-items.controller.ts` is the write side. Both sit on the
 * same table; kept as separate controllers because one is public/cached and
 * locale-resolved and the other is authenticated and admin-shaped.
 *
 * 26-backend-code-review.md H2/11-architecture.md's "rate limits on login,
 * contact and search": this used to be class-level `@SkipThrottle()` (B1-1),
 * which also exempted `byType` — the one public endpoint doing real work
 * (search) from the one throttle the architecture doc promises for it. The
 * skip is now per-method: `bySlug` (item detail, no search, no per-caller
 * cost) keeps it; `byType` gets its own tighter `@Throttle` instead.
 */
@Controller('library')
export class LibraryPublicController {
  constructor(
    @InjectRepository(LibraryItem) private readonly repo: Repository<LibraryItem>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // B3-1: `@Query() query` (whole-object destructure) gives @nestjs/swagger
  // no individual param names to infer at all — the route documented only
  // the `:type` path param, though the handler reads page/limit/itemLang/q.
  // Named explicitly so a generated client knows they exist.
  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @ApiQuery({ name: 'itemLang', required: false, type: String, description: "The item's own spoken language (ha/am/ar/sw/…) — not the UI locale." })
  @ApiQuery({ name: 'q', required: false, type: String })
  // H2/11-architecture.md: the one public endpoint doing real work (search)
  // gets its own throttle rather than the blanket B1-1 skip — see the class
  // comment. Applies to the whole handler, not just a `?q=` request, since
  // it is the same route either way.
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Public()
  @Get(':type')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('library')
  @CacheKeyParams('page', 'limit', 'itemLang', 'q')
  async byType(@Param('type') rawType: string, @Query() query: Record<string, unknown>, @Req() req: RequestContext) {
    const type = PLURAL_TO_SINGULAR[rawType] ?? rawType;
    if (!LIBRARY_TYPES.includes(type as LibraryItemType)) {
      throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Unknown library type');
    }

    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });

    const qb = this.repo
      .createQueryBuilder('i')
      .leftJoinAndSelect('i.coverAsset', 'cover')
      .where('i.type = :type', { type })
      .andWhere('i.isPublished = true');

    // FR-L-02/4.1: the frontend's HTTP interceptor appends the UI locale as
    // `?lang=` on *every* request, never `?itemLang=`. `?lang=` is
    // `LocaleInterceptor`'s own query key for the UI locale
    // (locale.interceptor.ts) — it is never this endpoint's content-
    // language facet, whatever the two previously shared. 30-backend-
    // finishing-prompt.md §2 (task 3a): a `readString(query,'itemLang') ??
    // readString(query,'lang')` fallback here (added for callers still
    // sending the old key) reproduced exactly the defect this rename was
    // meant to fix — the frontend's `?lang=<ar|en>` on every request
    // silently facet-filtered every library page to items whose spoken
    // language happened to match the UI locale, near-empty on `/en` and
    // Arabic-only on `/ar`. `itemLang` only, no fallback.
    //
    // H2: `readString` rather than a bare `query.itemLang` — a repeated key
    // (`querystring.parse` turns it into an array) used to reach mysql2 as
    // a non-string bind parameter and 500. A non-string value is now
    // treated as "no filter", the same as an absent one.
    const itemLangParam = readString(query, 'itemLang');
    if (itemLangParam) {
      qb.andWhere('i.languageCode = :lang', { lang: itemLangParam });
    }

    // B3-4: FEATURE_LIBRARY_SEARCH was validated at boot and never read —
    // `?q=` worked unconditionally regardless of the flag's value. A `?q=`
    // sent while the feature is off is ignored (falls through to an
    // unfiltered list), the same as if the caller had never sent it,
    // rather than erroring.
    //
    // H2: same `readString` guard — `normalizeAr()`'s first operation is
    // `.toLowerCase()`, which throws on anything but a string. A repeated
    // `?q=` key used to produce an unauthenticated, unthrottled 500 on this
    // route (it carries no class-level throttle exemption to begin with
    // now, but the crash itself was independent of that).
    const qParam = readString(query, 'q');
    if (this.env.FEATURE_LIBRARY_SEARCH && qParam !== undefined) {
      // 30-backend-finishing-prompt.md §2.3: `q` stays in the cache key
      // above so a search can never *read back* a stale unfiltered
      // response, but it is never worth *writing* — a distinct search
      // term is a cache miss every time regardless of how many other
      // callers searched, so caching it buys no future hit and only
      // spends the LRU's eviction budget on a key nobody will ask for
      // again. Same reasoning for the too-short-term empty page below.
      req.skipCacheWrite = true;
      const term = normalizeAr(qParam);
      if (term.length < MIN_SEARCH_TERM_LENGTH) {
        return { data: [], total: 0, page, limit };
      }
      qb.andWhere('MATCH(i.search_text) AGAINST (:term IN NATURAL LANGUAGE MODE)', { term });
    }

    // B1-2: FR-L-01 and FR-G-06 both specify sort_order, not publishedOn —
    // ordering by date silently discarded an editor's manual reordering on
    // all four library pages. `.id` as a tiebreaker also makes paging
    // deterministic for rows sharing a sortOrder, which `publishedOn DESC`
    // alone didn't guarantee either (publishedOn is nullable).
    qb.orderBy('i.sortOrder', 'ASC').addOrderBy('i.id', 'ASC');

    // 30-backend-finishing-prompt.md §2.5 (task 5): checked here, after
    // every filter above is already on `qb`, so `getCount()` reports the
    // real *filtered* total (matching `type` and, if present, `itemLang`)
    // rather than 0 — and still after the `?q=` case above, which sets its
    // own `skipCacheWrite` and returns early regardless. `beyondMaxOffset`
    // itself still means "never run the `OFFSET`-bearing query" (H1's
    // point).
    if (beyondMaxOffset) {
      req.skipCacheWrite = true;
      const total = await qb.getCount();
      return { data: [], total, page, limit };
    }

    qb.skip(offset).take(limit);

    const [data, total] = await qb.getManyAndCount();
    return { data: data.map(toPublicLibraryItem), total, page, limit };
  }

  @ApiQuery({ name: 'preview', required: false, type: String, description: 'FR-G-05: a token from GET /admin/preview-token, lets this show an unpublished row.' })
  @Public()
  @Get('items/:slug')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('library')
  @SkipThrottle()
  // 30-backend-finishing-prompt.md §2.3: `preview` bypasses the cache
  // entirely (cache.interceptor.ts) before this key is ever built — see
  // news.controller.ts's identical bySlug comment.
  @CacheKeyParams()
  async bySlug(@Param('slug') slug: string, @Query() query: Record<string, unknown>): Promise<PublicLibraryItem> {
    // B0-3: `language` was joined but never read beyond the raw
    // `languageCode` column already on the entity — dropped along with the
    // projection, not just left unused.
    //
    // 7.8/FR-G-05: fetched without the isPublished filter, same reasoning
    // as news.controller.ts's bySlug — an unpublished row is a 404 unless
    // `?preview=` carries a token minted for this exact (collection, id).
    const item = await this.repo.findOne({
      where: { slug },
      relations: { coverAsset: true },
    });
    if (!item || !this.isVisible(item, query)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    return toPublicLibraryItem(item);
  }

  private isVisible(item: LibraryItem, query: Record<string, unknown>): boolean {
    if (item.isPublished) return true;
    const token = readString(query, 'preview');
    return !!token && verifyPreviewToken(this.env.APP_ENCRYPTION_KEY, 'library_items', item.id, token);
  }
}
