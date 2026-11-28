import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CrudController, isHousekeepingPatch } from '../common/crud/crud.factory.js';
import { CacheService } from '../cache/cache.service.js';
import { ArtworkService } from '../media/artwork.service.js';
import { LibraryItem, type LibraryItemType, type ProviderSourceType } from '../database/entities/library-item.entity.js';
import { resolveProvider, youtubeHqDefaultUrl, youtubeMaxResUrl } from './providers/provider-resolver.js';
import { buildLibrarySearchText } from './search-text.js';
import { generateUniqueSlug } from '../common/text/slugify.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import type { RequestContext } from '../common/request-context.js';
import {
  CreateLibraryItemDto,
  UpdateLibraryItemDto,
  ResolveLinkDto,
  createLibraryItemSchema,
  updateLibraryItemSchema,
} from './dto/library-item.dto.js';

/** Doc 45 §B2: the sources refresh-cover can fetch artwork from. */
const ARTWORK_PROVIDERS = new Set<ProviderSourceType>(['youtube', 'soundcloud', 'spotify']);

/** 12-database.md §3.5's matrix — `image` isn't in it: image items never go through the resolver. */
const TYPE_SOURCE_MATRIX: Record<Exclude<LibraryItemType, 'image'>, ProviderSourceType[]> = {
  video: ['youtube', 'link'],
  audio: ['soundcloud', 'spotify', 'link'],
  podcast: ['spotify', 'soundcloud', 'youtube', 'link'],
};

/**
 * Whether a re-sent `sourceUrl` differs from what is stored. The stored value
 * is the resolver's canonical form, so the raw paste is compared trimmed;
 * an empty value against a stored link is a change (clearing it).
 */
export function sourceChanged(sent: string | null, current: Pick<LibraryItem, 'sourceUrl'>): boolean {
  const next = (sent ?? '').trim();
  return next !== (current.sourceUrl ?? '').trim();
}

const BaseLibraryItemsController = CrudController<LibraryItem>({
  path: 'admin/library',
  entity: LibraryItem,
  createDto: createLibraryItemSchema,
  updateDto: updateLibraryItemSchema,
  publishable: true,
  sortable: true,
  searchable: ['titleAr', 'titleEn', 'presenterAr', 'presenterEn'],
  // `'library'` is the tag library-public.controller.ts actually serves under
  // (:63 and :114). The kernel's primary purge uses the *table* name
  // (`library_items`), which no route is tagged with, so before this line
  // every library write — publish, reorder, and critically *unpublish* — was
  // invisible on the public site for a full CACHE_TTL_SECONDS and up to 10x
  // that behind a CDN's stale-while-revalidate. CacheTagAssertion now refuses
  // to boot if this is dropped again.
  // `'languages'`: GET /languages carries per-language library counts
  // (docs/41 §2), which change whenever an item is (un)published.
  extraPurgeTags: ['home', 'library', 'languages'],
  label: (i) => i.titleAr,
  // I-7: the redirect is keyed on the *web* page path (african_web
  // app.routes.ts `library/item/:slug`, looked up by its SSR server without
  // the locale prefix), not the API route `library/items/:slug` — keyed on
  // the API route it never matched a visitor's URL. Migration 026 rewrites
  // rows saved in the old form.
  redirectFrom: (i) => (i.slug ? `/library/item/${i.slug}` : null),
  publishRules: assertLibraryItemPublishable,
  // Nov 2026 review: `create` never runs publishRules (same as posts, doc 49),
  // so an item created straight into the published state had no cover or no
  // playable source. `update` is covered by the kernel's own publishRules call.
  validate: (item, _dto, ctx) => {
    if (ctx.isCreate && item.isPublished) assertLibraryItemPublishable(item);
  },
});

function assertLibraryItemPublishable(item: LibraryItem): void {
  if (item.type === 'image') {
    if (!item.coverAssetId) {
      throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'A cover image is required before publishing', {
        field: 'coverAssetId',
      });
    }
    return;
  }
  // FR-L-09 / FR-M-06: every other type needs a fully resolved provider source.
  if (!item.providerRef || !item.embedUrl) {
    throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'A resolved provider link is required before publishing', {
      field: 'sourceUrl',
    });
  }
}

@Controller('admin/library')
export class LibraryItemsController extends BaseLibraryItemsController {

  constructor(
    @InjectRepository(LibraryItem) repo: Repository<LibraryItem>,
    cache: CacheService,
    @InjectDataSource() dataSource: DataSource,
    private readonly artwork: ArtworkService,
  ) {
    super(repo, cache, dataSource);
  }

  /**
   * Exposed to the editor form before save (FR-L-19): resolves a pasted
   * link and reports a `duplicateOf` match from `ix_library_source` without
   * writing anything. Throws the same UNSUPPORTED_PROVIDER as
   * `resolveSource()` below on an unrecognised link (B1-4) — this preview
   * and the actual save now agree.
   */
  // B1: unlike every other admin route, this one fans out to a third-party
  // oEmbed endpoint per call and had no throttle of its own beyond the
  // global 100/min — generous enough for normal editing (pasting a handful
  // of links while building an item) while still bounding a buggy or
  // malicious client from using this as an open outbound-request relay.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('resolve')
  async resolve(@Body() dto: ResolveLinkDto) {
    const resolution = await resolveProvider(dto.url);
    if (!resolution) {
      throw new ProblemException(422, ErrorCode.UNSUPPORTED_PROVIDER, 'This link is not from a supported provider');
    }
    const { provider, oembed } = resolution;

    let duplicateOf: { id: string; slug: string; titleAr: string } | null = null;
    if (provider.providerRef) {
      const existing = await this.repo.findOne({
        where: { sourceType: provider.sourceType, providerRef: provider.providerRef },
      });
      if (existing) duplicateOf = { id: existing.id, slug: existing.slug, titleAr: existing.titleAr };
    }

    return {
      sourceType: provider.sourceType,
      providerRef: provider.providerRef || null,
      embedUrl: provider.embedUrl || null,
      title: oembed?.title ?? null,
      artworkUrl: oembed?.artworkUrl ?? null,
      durationSeconds: oembed?.durationSeconds ?? null,
      duplicateOf,
    };
  }

  /**
   * FR-L-18/B2: items the nightly link check (maintenance.service.ts) most
   * recently flagged as unavailable — never auto-unpublished, just listed
   * here for an editor to look at.
   *
   * Route-order note (same family as C4): this must be declared before
   * `get(':id')` is scanned so `/admin/library/broken` doesn't fall through
   * to `get()` with `id = 'broken'`. Nest's MetadataScanner visits a
   * subclass's own methods, in declaration order, before walking up to the
   * inherited base class (crud.factory.ts's comment above `reorderBodySchema`
   * explains this same mechanism for the `resolve` vs `create` case above)
   * — so a method declared anywhere on this subclass registers ahead of the
   * base class's `Get(':id')` regardless of source order within this file.
   * Verified directly against a running Express instance, not just
   * decorator metadata, before relying on it.
   */
  @Get('broken')
  broken() {
    return this.repo.find({
      where: { isPublished: true, isAvailable: false },
      order: { checkedAt: 'DESC' },
      relations: { coverAsset: true },
    });
  }

  /**
   * Doc 45 §B2: re-downloads the cover from the item's provider — for an item
   * whose cover file is missing (production's dev fixtures) or just poor.
   * YouTube tries the full-resolution frame first and falls back to
   * hqdefault; every other provider uses its oEmbed artwork. The cover is
   * replaced only when a download succeeds, and the old asset is left in the
   * media library (it may be used elsewhere; the integrity report and the
   * orphan audit list it if not).
   *
   * If the downloaded bytes match an existing asset whose files are missing,
   * MediaService.upload rebuilds that asset in place (same publicId) rather
   * than creating a new one.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post(':id/refresh-cover')
  async refreshCover(@Param('id') id: string, @Req() req: RequestContext): Promise<LibraryItem> {
    const item = await this.repo.findOne({ where: { id }, relations: { coverAsset: true } });
    if (!item) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Library item not found');
    // A plain `link` (or `upload`) source has no artwork to fetch: that is a
    // property of the item, not a provider outage, so 409 rather than 502.
    if (item.type === 'image' || !item.sourceUrl || !ARTWORK_PROVIDERS.has(item.sourceType)) {
      throw new ProblemException(409, ErrorCode.COVER_NOT_REFRESHABLE, 'This item has no provider link to fetch a cover from', {
        field: 'sourceUrl',
      });
    }

    const altAr = item.coverAsset?.altAr || item.titleAr;
    const candidates: string[] = [];
    if (item.sourceType === 'youtube' && item.providerRef) {
      candidates.push(youtubeMaxResUrl(item.providerRef), youtubeHqDefaultUrl(item.providerRef));
    } else {
      const artworkUrl = (await resolveProvider(item.sourceUrl))?.oembed?.artworkUrl;
      if (artworkUrl) candidates.push(artworkUrl);
    }

    const coverAssetId = await this.artwork.downloadFirst(candidates, req.user!.id, altAr);
    if (coverAssetId) return super.update(id, { coverAssetId }, req);
    throw new ProblemException(502, ErrorCode.ARTWORK_UNAVAILABLE, "The provider's artwork could not be downloaded — the cover is unchanged");
  }

  @Post()
  override async create(@Body() dto: CreateLibraryItemDto, @Req() req: RequestContext): Promise<LibraryItem> {
    const slug = await generateUniqueSlug(this.repo, dto.titleEn, dto.titleAr, `${dto.type}-${Date.now()}`);
    const patch: Record<string, unknown> = { ...dto, slug, createdBy: req.user!.id };

    if (dto.type === 'image') {
      // Images are uploads, not provider links: a pasted URL means nothing here.
      patch.sourceUrl = null;
    } else if (dto.sourceUrl) {
      // Library redesign: a cover the editor picked is kept — the provider's
      // artwork only fills an empty one.
      Object.assign(patch, await this.resolveSource(dto.sourceUrl, dto.type, req.user!.id, dto.titleAr, !!dto.coverAssetId));
    }
    patch.searchText = buildLibrarySearchText(patch as Parameters<typeof buildLibrarySearchText>[0]);

    return super.create(patch, req);
  }

  // C4: no need to redeclare `reorder` here — the inherited `POST /reorder`
  // route is a different HTTP method from this override's `PATCH /:id`, so
  // it can never be shadowed by it, regardless of registration order.
  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdateLibraryItemDto, @Req() req: RequestContext): Promise<LibraryItem> {
    if (dto.slug) {
      const existing = await this.repo.findOne({ where: { slug: dto.slug } });
      if (existing && existing.id !== id) {
        throw new ProblemException(409, ErrorCode.SLUG_TAKEN, 'That slug is already in use');
      }
    }

    const current = await this.findOrNotFound(id);
    const patch: Record<string, unknown> = { ...dto };
    const effectiveType = dto.type ?? current.type;

    if (effectiveType === 'image') {
      if (dto.sourceUrl !== undefined) patch.sourceUrl = null;
    } else if (dto.sourceUrl !== undefined && sourceChanged(dto.sourceUrl, current)) {
      // Library redesign — the scan's worst bug: the admin form re-sends
      // `sourceUrl` on every save, which used to re-resolve the provider,
      // re-download its artwork, overwrite the editor's cover and orphan a
      // media asset each time (and fail the save whenever the provider was
      // down). Now only a link that actually changed is resolved, and its
      // artwork only fills an empty cover.
      const keepCover = (dto.coverAssetId !== undefined ? dto.coverAssetId : current.coverAssetId) !== null;
      Object.assign(patch, await this.resolveSource(dto.sourceUrl, effectiveType, req.user!.id, dto.titleAr ?? current.titleAr, keepCover));
    } else if (dto.sourceUrl !== undefined) {
      // Same link as stored: leave the resolved fields exactly as they are.
      delete patch.sourceUrl;
    }

    // Doc 49: a sort/unpublish-only PATCH changes no searchable text — and
    // adding the derived field would stop the kernel recognising it as
    // housekeeping (isHousekeepingPatch), so it would run the content rules.
    if (!isHousekeepingPatch(dto as Record<string, unknown>)) {
      const merged = { ...current, ...patch };
      patch.searchText = buildLibrarySearchText(merged as Parameters<typeof buildLibrarySearchText>[0]);
    }

    return super.update(id, patch, req);
  }

  private async resolveSource(
    sourceUrl: string | null | undefined,
    type: Exclude<LibraryItemType, 'image'>,
    uploaderId: string,
    // B1-5: used only as a fallback alt text for a resolver-downloaded
    // cover when oEmbed reports no title of its own — see below.
    fallbackTitleAr: string,
    /** The item already has (or is being given) a cover: don't download the provider's. */
    keepCover = false,
  ): Promise<Partial<LibraryItem>> {
    if (!sourceUrl) return {};

    const resolution = await resolveProvider(sourceUrl);
    if (!resolution) {
      // B1-4: FR-L-12 is explicit — an unrecognised link is refused at save,
      // naming the supported platforms, not saved as a silent "link" draft.
      // This also matches what `resolve()` above already throws for the
      // same input; the two were previously inconsistent. A `sourceType:
      // 'link'` row could never actually be published anyway (publishRules
      // always requires a resolved providerRef + embedUrl, which a plain
      // 'link' row never has), so nothing that could have shipped is lost.
      throw new ProblemException(
        422,
        ErrorCode.UNSUPPORTED_PROVIDER,
        'This link is not from a supported provider — supported platforms are YouTube, SoundCloud and Spotify',
      );
    }

    if (!TYPE_SOURCE_MATRIX[type].includes(resolution.provider.sourceType)) {
      throw new ProblemException(
        409,
        ErrorCode.SOURCE_TYPE_MISMATCH,
        `"${type}" items do not accept a ${resolution.provider.sourceType} link`,
      );
    }

    const patch: Partial<LibraryItem> = {
      sourceType: resolution.provider.sourceType,
      sourceUrl: resolution.provider.canonicalUrl,
      providerRef: resolution.provider.providerRef || null,
      embedUrl: resolution.provider.embedUrl || null,
      providerTitle: resolution.oembed?.title ?? null,
    };

    if (resolution.oembed?.artworkUrl && !keepCover) {
      // B1-5: oEmbed reporting no title used to leave altAr null on a cover
      // the editor never explicitly chose — assertAltTextReady
      // (crud.factory.ts) then rejected the *entire* create/update, naming
      // an asset id the editor had never seen, and orphaning the
      // already-downloaded file and its variants on disk. Falling back to
      // the item's own title (always a non-empty, required field) means
      // this cover always has real alt text, closing the gate entirely.
      const altAr = resolution.oembed.title ?? fallbackTitleAr;
      const coverAssetId = await this.artwork.download(resolution.oembed.artworkUrl, uploaderId, altAr);
      if (coverAssetId) patch.coverAssetId = coverAssetId;
    }

    return patch;
  }
}
