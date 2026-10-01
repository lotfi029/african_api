import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import type { Post } from '../database/entities/post.entity.js';
import { toPublicAsset, PublicMediaAssetSchema, type PublicMediaAsset } from '../media/public-media-asset.js';

/** Doc 49 §2: length of the plain-text excerpt derived from the body when `excerpt` is empty. */
export const EXCERPT_FALLBACK_CHARS = 180;

/** `MarkdownService.toPlainText`, passed in so this mapper stays a plain function. */
export type PlainTextFn = (markdown: string | null | undefined, max: number) => string;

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

/** Doc 49 §2: the published neighbour of a post, by `published_on, id`. */
export interface PublicPostNeighbour {
  slug: string;
  titleAr: string;
  titleEn: string | null;
}

export interface PublicPostDetail extends PublicPost {
  /** The next older published post, or null at the end of the feed. */
  prev: PublicPostNeighbour | null;
  /** The next newer published post, or null at the start of the feed. */
  next: PublicPostNeighbour | null;
}

/**
 * Doc 49 §2: an empty excerpt falls back to the first 180 characters of the
 * body's plain text, cut on a word boundary — in the response only, nothing
 * is stored — so every card has a line of text. The English side only
 * falls back to the English body; with neither, it stays null and
 * LocaleInterceptor serves the Arabic excerpt.
 */
function excerptOrFallback(excerpt: string | null, body: string | null, plainText?: PlainTextFn): string | null {
  if (excerpt && excerpt.trim()) return excerpt;
  if (!plainText || !body) return excerpt;
  return plainText(body, EXCERPT_FALLBACK_CHARS) || excerpt;
}

/** `post.bodyAr`/`bodyEn` must still be Markdown when `plainText` is passed. */
export function toPublicPost(post: Post, plainText?: PlainTextFn): PublicPost {
  return {
    id: post.id,
    slug: post.slug,
    titleAr: post.titleAr,
    titleEn: post.titleEn,
    excerptAr: excerptOrFallback(post.excerptAr, post.bodyAr, plainText),
    excerptEn: excerptOrFallback(post.excerptEn, post.bodyEn, plainText),
    bodyAr: post.bodyAr,
    bodyEn: post.bodyEn,
    publishedOn: post.publishedOn,
    coverAsset: toPublicAsset(post.coverAsset),
  };
}

export function toPublicPostNeighbour(post: Pick<Post, 'slug' | 'titleAr' | 'titleEn'> | null): PublicPostNeighbour | null {
  return post ? { slug: post.slug, titleAr: post.titleAr, titleEn: post.titleEn } : null;
}

/*
 * Doc 49: OpenAPI shapes for the news routes. Bilingual pairs are listed as
 * the API emits them before LocaleInterceptor collapses `xAr`/`xEn` into
 * `x` — same convention as PublicMediaAssetSchema's `altAr`/`altEn`.
 * `implements` keeps each class in step with its interface.
 */

@ApiSchema({ name: 'PublicPostListItem' })
export class PublicPostListItemSchema implements PublicPost {
  @ApiProperty()
  id: string;
  @ApiProperty()
  slug: string;
  @ApiProperty()
  titleAr: string;
  @ApiProperty({ type: String, nullable: true })
  titleEn: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Falls back to the first 180 characters of the body as plain text when empty.' })
  excerptAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  excerptEn: string | null;
  @ApiProperty({ type: String, nullable: true, deprecated: true, description: 'Raw Markdown. Deprecated on the list: read the body from GET /news/{slug}. Removed in a later release.' })
  bodyAr: string | null;
  @ApiProperty({ type: String, nullable: true, deprecated: true })
  bodyEn: string | null;
  @ApiProperty({ format: 'date' })
  publishedOn: string;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true })
  coverAsset: PublicMediaAsset | null;
}

@ApiSchema({ name: 'PublicPostList' })
export class PublicPostListSchema {
  @ApiProperty({ type: [PublicPostListItemSchema] })
  data: PublicPost[];
  @ApiProperty()
  total: number;
  @ApiProperty()
  page: number;
  @ApiProperty()
  limit: number;
}

@ApiSchema({ name: 'PublicPostNeighbour' })
export class PublicPostNeighbourSchema implements PublicPostNeighbour {
  @ApiProperty()
  slug: string;
  @ApiProperty()
  titleAr: string;
  @ApiProperty({ type: String, nullable: true })
  titleEn: string | null;
}

@ApiSchema({ name: 'PublicPostDetail' })
export class PublicPostDetailSchema implements PublicPostDetail {
  @ApiProperty()
  id: string;
  @ApiProperty()
  slug: string;
  @ApiProperty()
  titleAr: string;
  @ApiProperty({ type: String, nullable: true })
  titleEn: string | null;
  @ApiProperty({ type: String, nullable: true })
  excerptAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  excerptEn: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Sanitised HTML rendered from Markdown.' })
  bodyAr: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Sanitised HTML rendered from Markdown.' })
  bodyEn: string | null;
  @ApiProperty({ format: 'date' })
  publishedOn: string;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true })
  coverAsset: PublicMediaAsset | null;
  @ApiProperty({ type: PublicPostNeighbourSchema, nullable: true, description: 'Next older published post (published_on DESC, id DESC); null at the end, or when this post has no published_on.' })
  prev: PublicPostNeighbour | null;
  @ApiProperty({ type: PublicPostNeighbourSchema, nullable: true, description: 'Next newer published post; null at the start.' })
  next: PublicPostNeighbour | null;
}

@ApiSchema({ name: 'PublicPostSlug' })
export class PublicPostSlugSchema {
  @ApiProperty()
  slug: string;
  @ApiProperty({ format: 'date' })
  publishedOn: string;
}
