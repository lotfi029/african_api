/**
 * AFRICA-PERF-2.3: the memo of which media assets are publicly readable
 * (media.service.ts isPubliclyReadable) lives under its own tag. It used to be
 * stored under `home`, `news`, … directly, so any write to any of them — a
 * typo fixed in a partner's bio — threw away every cached image check.
 */
export const ASSET_PUBLISH_TAG = 'asset-publish';

/**
 * Every tag that a write to an asset-owning collection purges (the list was
 * ASSET_PUBLIC_MEMO_TAGS in media.service.ts — see the comment there for why
 * it covers all thirteen owners). Purging one of these still drops the
 * publish memo by default; only a caller that knows its write cannot change
 * which assets are public (CrudFactory: an update without `isPublished` or an
 * `*AssetId` field, or a reorder) opts out. Safe by default for every
 * hand-written write path.
 */
export const ASSET_OWNER_TAGS: readonly string[] = ['home', 'news', 'governance', 'library', 'beneficiaries', 'licensing', 'partners'];

/** A write that sets publish state or points a row at a (different) asset. */
export function touchesAssetPublication(fields: Record<string, unknown>): boolean {
  return Object.keys(fields).some((k) => k === 'isPublished' || /assetid$/i.test(k));
}
