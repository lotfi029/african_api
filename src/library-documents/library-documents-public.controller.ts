import { Controller, Get, Inject, Param, Query, Req, UseInterceptors } from '@nestjs/common';
import { ApiExtraModels, ApiQuery } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { readPageLimit, readString } from '../common/query/list-params.js';
import type { RequestContext } from '../common/request-context.js';
import { LIBRARY_DOCUMENT_TYPES, LibraryDocument, type LibraryDocumentType } from '../database/entities/library-document.entity.js';
import { verifyPreviewToken } from '../auth/preview-token.util.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { LIBRARY_SORTS, applySort, likePattern, readSort } from '../library/library-query.js';
import { PublicLibraryDocumentSchema, toPublicLibraryDocument, type PublicLibraryDocument } from './public-library-document.js';

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 48;

/** The web app's page slugs are plural (library/books, library/files); accept both. */
const PLURAL_TO_SINGULAR: Record<string, LibraryDocumentType> = { books: 'book', files: 'file' };

/** The public read side of «الكتب» / «الملفات». `library-documents.controller.ts` is the write side. */
@Controller('library-documents')
@ApiExtraModels(PublicLibraryDocumentSchema)
@SkipThrottle()
export class LibraryDocumentsPublicController {
  constructor(
    @InjectRepository(LibraryDocument) private readonly repo: Repository<LibraryDocument>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @ApiQuery({ name: 'itemLang', required: false, type: String, description: "The document's own language — not the UI locale." })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'sort', required: false, enum: LIBRARY_SORTS })
  @Public()
  @Get(':type')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('library')
  @CacheKeyParams('page', 'limit', 'itemLang', 'q', 'sort')
  async byType(@Param('type') rawType: string, @Query() query: Record<string, unknown>, @Req() req: RequestContext) {
    const type = PLURAL_TO_SINGULAR[rawType] ?? rawType;
    if (!LIBRARY_DOCUMENT_TYPES.includes(type as LibraryDocumentType)) {
      throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Unknown library document type');
    }

    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });

    const qb = this.repo
      .createQueryBuilder('d')
      .leftJoinAndSelect('d.coverAsset', 'cover')
      .leftJoinAndSelect('d.fileAsset', 'file')
      .where('d.type = :type', { type })
      .andWhere('d.isPublished = true');

    const itemLang = readString(query, 'itemLang');
    if (itemLang) qb.andWhere('d.languageCode = :lang', { lang: itemLang });

    // Library redesign: a plain substring search (documents have no FULLTEXT
    // index; there are a few dozen of them). Never cached — see library-public.
    const q = readString(query, 'q')?.trim();
    if (q) {
      req.skipCacheWrite = true;
      qb.andWhere('(d.titleAr LIKE :like OR d.titleEn LIKE :like OR d.authorAr LIKE :like OR d.authorEn LIKE :like)', { like: likePattern(q) });
    }

    applySort(qb, 'd', readSort(query, 'editor'), ['createdAt']);

    if (beyondMaxOffset) {
      req.skipCacheWrite = true;
      const total = await qb.getCount();
      return { data: [], total, page, limit };
    }

    const [data, total] = await qb.offset(offset).limit(limit).getManyAndCount();
    return { data: data.map(toPublicLibraryDocument), total, page, limit };
  }

  @ApiQuery({ name: 'preview', required: false, type: String, description: 'A token from GET /admin/preview-token, lets this show an unpublished row.' })
  @Public()
  @Get('items/:slug')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('library')
  // `preview` bypasses the cache entirely (cache.interceptor.ts).
  @CacheKeyParams()
  async bySlug(@Param('slug') slug: string, @Query() query: Record<string, unknown>): Promise<PublicLibraryDocument> {
    // Same rule as library-public's bySlug: a draft is a 404 unless the
    // request carries a preview token minted for this exact row.
    const doc = await this.repo.findOne({ where: { slug }, relations: { coverAsset: true, fileAsset: true } });
    if (!doc || !this.isVisible(doc, query)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    return toPublicLibraryDocument(doc);
  }

  private isVisible(doc: LibraryDocument, query: Record<string, unknown>): boolean {
    if (doc.isPublished) return true;
    const token = readString(query, 'preview');
    return !!token && verifyPreviewToken(this.env.APP_ENCRYPTION_KEY, 'library_documents', doc.id, token);
  }
}
