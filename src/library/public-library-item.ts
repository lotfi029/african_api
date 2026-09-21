import type { LibraryItem, LibraryItemType, ProviderSourceType } from '../database/entities/library-item.entity.js';
import { toPublicAsset, type PublicMediaAsset } from '../media/public-media-asset.js';

/**
 * The subset of `LibraryItem` safe to serve to anonymous visitors (B0-3).
 *
 * `sourceUrl`, `isAvailable` and `sortOrder` are kept deliberately —
 * african_web's scripts/check-contract.mjs declares all three as required
 * keys on the wire, and D-12 only forbids building an *iframe* from
 * `sourceUrl` (always use `embedUrl` for that); it never says the field is
 * private. Dropped: `searchText` (an internal FTS copy), `createdBy` /
 * `creator` (the joined `User`, same class of leak as B0-0), `providerRef`
 * (an internal provider id, not on the frontend's declared shape),
 * `providerTitle` (kept only for editor reference), `checkedAt` (dropped
 * despite being non-sensitive — not on the declared shape either),
 * `fileAssetId` (reserved, unused in v1), `isPublished` (redundant — only
 * published rows are ever returned) and the two timestamp columns.
 */
export interface PublicLibraryItem {
  id: string;
  type: LibraryItemType;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  nativeTitle: string | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
  languageCode: string;
  presenterAr: string | null;
  presenterEn: string | null;
  seriesAr: string | null;
  seriesEn: string | null;
  episodeNo: number | null;
  durationSeconds: number | null;
  publishedOn: string | null;
  coverAsset: PublicMediaAsset | null;
  sourceType: ProviderSourceType;
  sourceUrl: string | null;
  embedUrl: string | null;
  isAvailable: boolean;
  sortOrder: number;
}

export function toPublicLibraryItem(item: LibraryItem): PublicLibraryItem {
  return {
    id: item.id,
    type: item.type,
    slug: item.slug,
    titleAr: item.titleAr,
    titleEn: item.titleEn,
    nativeTitle: item.nativeTitle,
    descriptionAr: item.descriptionAr,
    descriptionEn: item.descriptionEn,
    languageCode: item.languageCode,
    presenterAr: item.presenterAr,
    presenterEn: item.presenterEn,
    seriesAr: item.seriesAr,
    seriesEn: item.seriesEn,
    episodeNo: item.episodeNo,
    durationSeconds: item.durationSeconds,
    publishedOn: item.publishedOn,
    coverAsset: toPublicAsset(item.coverAsset),
    sourceType: item.sourceType,
    sourceUrl: item.sourceUrl,
    embedUrl: item.embedUrl,
    isAvailable: item.isAvailable,
    sortOrder: item.sortOrder,
  };
}
