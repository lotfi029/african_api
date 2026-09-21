import type { Post } from '../database/entities/post.entity.js';
import { toPublicAsset, type PublicMediaAsset } from '../media/public-media-asset.js';

/**
 * The subset of `Post` safe to serve to anonymous visitors.
 *
 * Drops `author` entirely (B0-0: the joined `User` — including
 * `passwordHash` before that column was made `select: false` — was being
 * serialized wholesale to `GET /news/:slug`, an anonymous, cached route),
 * plus `createdBy`, `isPublished`, `createdAt` and `updatedAt`, none of
 * which the public site reads or should see.
 */
export interface PublicPost {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  excerptAr: string | null;
  excerptEn: string | null;
  bodyAr: string | null;
  bodyEn: string | null;
  publishedOn: string;
  coverAsset: PublicMediaAsset | null;
}

export function toPublicPost(post: Post): PublicPost {
  return {
    id: post.id,
    slug: post.slug,
    titleAr: post.titleAr,
    titleEn: post.titleEn,
    excerptAr: post.excerptAr,
    excerptEn: post.excerptEn,
    bodyAr: post.bodyAr,
    bodyEn: post.bodyEn,
    publishedOn: post.publishedOn,
    coverAsset: toPublicAsset(post.coverAsset),
  };
}
