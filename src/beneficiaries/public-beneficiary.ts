import type { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import type { BeneficiaryPostAttachment } from '../database/entities/beneficiary-post-attachment.entity.js';
import { toPublicAsset, type PublicMediaAsset } from '../media/public-media-asset.js';

/**
 * The subset of a beneficiary post safe to serve to anonymous visitors
 * (docs/41 §3.7). A whitelist, never a spread of the entity: `createdBy`,
 * `author`, `isPublished`, `createdAt` and `updatedAt` stay server-side, and
 * assets go through `toPublicAsset`, which drops `storageKey`, `originalName`
 * and `checksumSha256`.
 */
export interface PublicBeneficiaryCard {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  /** Stored excerpt, else derived from the body at read time; never HTML. */
  excerptAr: string | null;
  excerptEn: string | null;
  personNameAr: string;
  personNameEn: string | null;
  personRoleAr: string | null;
  personRoleEn: string | null;
  countryAr: string | null;
  countryEn: string | null;
  programmeAr: string | null;
  programmeEn: string | null;
  rating: number | null;
  languageCode: string | null;
  publishedOn: string;
  isFeatured: boolean;
  /** The cover, else the first image attachment. */
  coverAsset: PublicMediaAsset | null;
  attachmentCounts: { image: number; pdf: number };
}

export interface PublicBeneficiaryNeighbour {
  slug: string;
  titleAr: string;
  titleEn: string | null;
}

export interface PublicBeneficiaryAttachment {
  id: string;
  captionAr: string | null;
  captionEn: string | null;
  asset: PublicMediaAsset;
}

export interface PublicBeneficiaryPost extends PublicBeneficiaryCard {
  /** Rendered, sanitised HTML (MarkdownService) — never raw Markdown. */
  bodyAr: string | null;
  bodyEn: string | null;
  attachments: PublicBeneficiaryAttachment[];
  /** The next-newer published post, or null. */
  prev: PublicBeneficiaryNeighbour | null;
  /** The next-older published post, or null. */
  next: PublicBeneficiaryNeighbour | null;
}

/** What the cards service works out per post, beyond the row itself. */
export interface CardExtras {
  excerptAr: string | null;
  excerptEn: string | null;
  coverAsset: PublicMediaAsset | null;
  attachmentCounts: { image: number; pdf: number };
}

export function toPublicBeneficiaryCard(post: BeneficiaryPost, extras: CardExtras): PublicBeneficiaryCard {
  return {
    id: post.id,
    slug: post.slug,
    titleAr: post.titleAr,
    titleEn: post.titleEn,
    excerptAr: extras.excerptAr,
    excerptEn: extras.excerptEn,
    personNameAr: post.personNameAr,
    personNameEn: post.personNameEn,
    personRoleAr: post.personRoleAr,
    personRoleEn: post.personRoleEn,
    countryAr: post.countryAr,
    countryEn: post.countryEn,
    programmeAr: post.programmeAr,
    programmeEn: post.programmeEn,
    rating: post.rating,
    languageCode: post.languageCode,
    publishedOn: post.publishedOn,
    isFeatured: post.isFeatured,
    coverAsset: extras.coverAsset,
    attachmentCounts: extras.attachmentCounts,
  };
}

export function toPublicBeneficiaryAttachment(attachment: BeneficiaryPostAttachment): PublicBeneficiaryAttachment | null {
  const asset = toPublicAsset(attachment.asset);
  if (!asset) return null;
  return { id: attachment.id, captionAr: attachment.captionAr, captionEn: attachment.captionEn, asset };
}

export function toPublicBeneficiaryPost(
  card: PublicBeneficiaryCard,
  parts: {
    bodyAr: string | null;
    bodyEn: string | null;
    attachments: PublicBeneficiaryAttachment[];
    prev: PublicBeneficiaryNeighbour | null;
    next: PublicBeneficiaryNeighbour | null;
  },
): PublicBeneficiaryPost {
  return { ...card, ...parts };
}
