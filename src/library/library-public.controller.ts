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
import { LibraryDocument } from '../database/entities/library-document.entity.js';
import { toPublicLibraryDocument, type PublicLibraryDocument } from '../library-documents/public-library-document.js';
import { LIBRARY_SORTS, applyDurationFilter, applySort, likePattern, readDurations, readSort, type LibrarySort } from './library-query.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';

const LIBRARY_TYPES: LibraryItemType[] = ['audio', 'video', 'podcast', 'image'];
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 48;
const MIN_SEARCH_TERM_LENGTH = 3; // matches innodb_ft_min_token_size (D-09)
/** The most rows the cross-type feed reads from each table (see feed()). */
const FEED_SCAN_MAX = 2000;

type FeedRow =
  | { kind: 'item'; at: number; title: string; order: number; row: PublicLibraryItem }
  | { kind: 'document'; at: number; title: string; order: number; row: PublicLibraryDocument };

/** The merged feed's order — the same three sorts each table was read in. */
function compareFeedRows(sort: LibrarySort): (a: FeedRow, b: FeedRow) => number {
  if (sort === 'title') return (a, b) => a.title.localeCompare(b.title, 'ar');
  if (sort === 'editor') return (a, b) => a.order - b.order || b.at - a.at;
  return (a, b) => b.at - a.at;
}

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
    @InjectRepository(LibraryDocument) private readonly documentRepo: Repository<LibraryDocument>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // B3-1: `@Query() query` (whole-object destructure) gives @nestjs/swagger
  // no individual param names to infer at all — named explicitly so a
  // generated client knows they exist.
  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @ApiQuery({ name: 'itemLang', required: false, type: String, description: "The item's own spoken language (ha/am/ar/sw/…) — not the UI locale." })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'sort', required: false, enum: LIBRARY_SORTS, description: 'editor (default for one type) | newest (default for all) | title' })
  @ApiQuery({ name: 'dur', required: false, type: String, description: 'Comma-separated duration buckets: short (< 15 min), medium (15–45), long (> 45).' })
  // H2/11-architecture.md: the one public endpoint doing real work (search)
  // gets its own throttle rather than the blanket B1-1 skip.
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Public()
  @Get(':type')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('library')
  @CacheKeyParams('page', 'limit', 'itemLang', 'q', 'sort', 'dur')
  async byType(@Param('type') rawType: string, @Query() query: Record<string, unknown>, @Req() req: RequestContext) {
    // Library redesign (option D): `all` is the cross-type feed — every
    // published link item, book and file — and what a language chip opens.
    if (rawType === 'all') return this.feed(query, req);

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

    // FR-L-02/4.1: `itemLang` only — never the UI locale's `lang` (see
    // locale.interceptor.ts); a repeated key reads as "no filter" (H2).
    const itemLangParam = readString(query, 'itemLang');
    if (itemLangParam) qb.andWhere('i.languageCode = :lang', { lang: itemLangParam });

    applyDurationFilter(qb, 'i', readDurations(query));

    // B3-4: `?q=` only while FEATURE_LIBRARY_SEARCH is on; otherwise ignored.
    const qParam = readString(query, 'q');
    if (this.env.FEATURE_LIBRARY_SEARCH && qParam !== undefined) {
      // A search term is a cache miss every time — never worth writing.
      req.skipCacheWrite = true;
      const term = normalizeAr(qParam);
      if (term.length < MIN_SEARCH_TERM_LENGTH) return { data: [], total: 0, page, limit };
      qb.andWhere('MATCH(i.search_text) AGAINST (:term IN NATURAL LANGUAGE MODE)', { term });
    }

    // B1-2: the editor's order by default (FR-L-01); newest/title on request.
    applySort(qb, 'i', readSort(query, 'editor'), ['publishedOn', 'createdAt']);

    if (beyondMaxOffset) {
      req.skipCacheWrite = true;
      return { data: [], total: await qb.getCount(), page, limit };
    }

    // offset/limit, not skip/take: the only join is many-to-one (no row
    // fan-out), and skip/take's two-query pagination can't order by the
    // COALESCE() that "newest" uses.
    const [data, total] = await qb.offset(offset).limit(limit).getManyAndCount();
    return { data: data.map(toPublicLibraryItem), total, page, limit };
  }

  /**
   * GET /library/all — link items, books and files in one list, each row
   * tagged with `kind` ('item' | 'document'). Same filters as one type
   * (itemLang, q, sort, dur); newest first by default, since an editor's
   * per-type order means nothing across types.
   *
   * The two tables are merged in memory: the library is a few hundred rows
   * (the site is deliberately simple, with in-process caching only), so each
   * side reads at most FEED_SCAN_MAX rows, already filtered and sorted, and
   * the merged page is cut from those. A library that ever outgrows this
   * needs a UNION query instead — `total` stays exact either way.
   */
  private async feed(query: Record<string, unknown>, req: RequestContext) {
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    const sort = readSort(query, 'newest');
    const durations = readDurations(query);
    const itemLang = readString(query, 'itemLang');

    const items = this.repo
      .createQueryBuilder('i')
      .leftJoinAndSelect('i.coverAsset', 'cover')
      .where('i.isPublished = true');
    if (itemLang) items.andWhere('i.languageCode = :lang', { lang: itemLang });
    applyDurationFilter(items, 'i', durations);

    const docs = this.documentRepo
      .createQueryBuilder('d')
      .leftJoinAndSelect('d.coverAsset', 'cover')
      .leftJoinAndSelect('d.fileAsset', 'file')
      .where('d.isPublished = true');
    if (itemLang) docs.andWhere('d.languageCode = :lang', { lang: itemLang });

    const qParam = readString(query, 'q');
    if (this.env.FEATURE_LIBRARY_SEARCH && qParam !== undefined) {
      req.skipCacheWrite = true;
      const term = normalizeAr(qParam);
      if (term.length < MIN_SEARCH_TERM_LENGTH) return { data: [], total: 0, page, limit };
      items.andWhere('MATCH(i.search_text) AGAINST (:term IN NATURAL LANGUAGE MODE)', { term });
      docs.andWhere('(d.titleAr LIKE :like OR d.titleEn LIKE :like OR d.authorAr LIKE :like OR d.authorEn LIKE :like)', { like: likePattern(qParam.trim()) });
    }

    applySort(items, 'i', sort, ['publishedOn', 'createdAt']);
    applySort(docs, 'd', sort, ['createdAt']);

    // A duration filter matches link items only: books and files have none.
    const [[itemRows, itemTotal], [docRows, docTotal]] = await Promise.all([
      items.limit(FEED_SCAN_MAX).getManyAndCount(),
      durations.length ? Promise.resolve([[], 0] as [LibraryDocument[], number]) : docs.limit(FEED_SCAN_MAX).getManyAndCount(),
    ]);
    const total = itemTotal + docTotal;
    if (beyondMaxOffset) {
      req.skipCacheWrite = true;
      return { data: [], total, page, limit };
    }

    const merged: FeedRow[] = [
      ...itemRows.map((i) => ({ kind: 'item' as const, at: i.publishedOn ? new Date(i.publishedOn).getTime() : i.createdAt.getTime(), title: i.titleAr, order: i.sortOrder, row: toPublicLibraryItem(i) })),
      ...docRows.map((d) => ({ kind: 'document' as const, at: d.createdAt.getTime(), title: d.titleAr, order: d.sortOrder, row: toPublicLibraryDocument(d) })),
    ];
    merged.sort(compareFeedRows(sort));
    const data = merged.slice(offset, offset + limit).map((r) => ({ kind: r.kind, ...r.row }));
    return { data, total, page, limit };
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
