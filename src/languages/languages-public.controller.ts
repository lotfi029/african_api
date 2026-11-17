import { Controller, Get, UseInterceptors } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import { Language } from '../database/entities/language.entity.js';
import { LibraryItem } from '../database/entities/library-item.entity.js';
import { toPublicLanguage, type PublicLanguage } from '../home/public-home.js';
import { loadLibraryCounts } from './library-counts.js';
import { LibraryDocument } from '../database/entities/library-document.entity.js';

/**
 * The language gateway list (`?p=...` in the prototype) — read side of
 * `admin/languages.controller.ts`. B1-1: skips the global throttle, same
 * reasoning as library-public.controller.ts.
 *
 * NFR-12 (7.6): deliberately left unpaginated, unlike governance.
 * controller.ts's members/meetings/documents. Those return an object,
 * so `total`/`page`/`limit` could be added as sibling fields without
 * touching the existing keys the frontend already reads; this route
 * returns a bare array (`african_web`'s gate.component.ts and
 * library-list.component.ts both call
 * `this.api.get<Language[]>('/languages')` directly), and a bare array has
 * no additive way to carry pagination metadata — wrapping it in
 * `{data,...}` would break both call sites outright, in a repo this
 * session was told not to edit. Nine rows today, nowhere near NFR-12's
 * ceiling; revisit once the frontend can coordinate the shape change.
 */
@Controller('languages')
@SkipThrottle()
export class LanguagesPublicController {
  constructor(
    @InjectRepository(Language) private readonly repo: Repository<Language>,
    @InjectRepository(LibraryItem) private readonly libraryRepo: Repository<LibraryItem>,
    @InjectRepository(LibraryDocument) private readonly libraryDocumentRepo: Repository<LibraryDocument>,
  ) {}

  @Public()
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTags('languages')
  // 30-backend-finishing-prompt.md §2.3: no query params read here either.
  @CacheKeyParams()
  async list(): Promise<PublicLanguage[]> {
    // 5.5: was the only public route besides parts of /home to return raw
    // entities — isPublished/createdAt/updatedAt reached anonymous
    // visitors for no reason.
    // docs/41 §2: `libraryCounts` is additive — the route still returns a bare
    // array, so the existing call sites keep working. Purged by library
    // writes through the `languages` tag.
    const [languages, counts] = await Promise.all([
      this.repo.find({ where: { isPublished: true }, order: { sortOrder: 'ASC' } }),
      loadLibraryCounts(this.libraryRepo, this.libraryDocumentRepo),
    ]);
    return languages.map((l) => toPublicLanguage(l, counts.get(l.code)));
  }
}
