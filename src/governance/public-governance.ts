import type { GovernanceBody } from '../database/entities/governance-body.entity.js';
import type { BodyMember } from '../database/entities/body-member.entity.js';
import type { Meeting } from '../database/entities/meeting.entity.js';
import type { MeetingAttachment } from '../database/entities/meeting-attachment.entity.js';
import type { DocCategory, DocCategoryLayout } from '../database/entities/doc-category.entity.js';
import type { Document } from '../database/entities/document.entity.js';
import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import { toPublicAsset, PublicMediaAssetSchema, type PublicMediaAsset } from '../media/public-media-asset.js';

// B0-3: every governance read joins a MediaAsset relation (photoAsset,
// minutesAsset, asset) and returned the whole entity wholesale — anonymous
// visitors received storageKey, checksumSha256, uploadedBy and
// originalName alongside every photo, PDF and attachment. None of these
// entities carry a User relation, so unlike news (B0-0) there's no
// credential-class leak here; the fix is dropping isPublished/sortOrder/
// timestamps (internal-only, not on the frontend's declared shape) and
// routing every asset through the shared toPublicAsset projection.

export interface PublicGovernanceBody {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
}

const hasText = (v: string | null | undefined): boolean => !!v && v.trim() !== '';

export function toPublicGovernanceBody(body: GovernanceBody): PublicGovernanceBody {
  return {
    id: body.id,
    slug: body.slug,
    nameAr: body.nameAr,
    nameEn: body.nameEn,
    descriptionAr: body.descriptionAr,
    descriptionEn: body.descriptionEn,
  };
}

/** Doc 51 §1.3: the hub page's body — the list shape plus the rendered intro and the cover. */
export interface PublicGovernanceBodyDetail extends PublicGovernanceBody {
  /** Sanitised HTML rendered from Markdown; null when empty. */
  introAr: string | null;
  introEn: string | null;
  coverAsset: PublicMediaAsset | null;
}

/** `render` is MarkdownService.render; `body.coverAsset` must be joined. */
export function toPublicGovernanceBodyDetail(body: GovernanceBody, render: (md: string | null) => string): PublicGovernanceBodyDetail {
  return {
    ...toPublicGovernanceBody(body),
    introAr: hasText(body.introAr) ? render(body.introAr) : null,
    introEn: hasText(body.introEn) ? render(body.introEn) : null,
    coverAsset: toPublicAsset(body.coverAsset),
  };
}

/** Doc 51 §1.3: GET /governance/bodies/:slug. */
export interface PublicBodyHub {
  body: PublicGovernanceBodyDetail;
  counts: { members: number; meetings: number };
  /** The first HUB_MEMBERS published members by sortOrder. */
  members: PublicBodyMember[];
  /** The latest HUB_MEETINGS published meetings by heldOn. */
  meetings: PublicMeeting[];
}

/** Also closes KNOWN-ISSUES.md #3 — `termFromYear` exists on the entity but wasn't reaching the wire. */
export interface PublicBodyMember {
  id: string;
  bodyId: string;
  nameAr: string;
  nameEn: string | null;
  roleAr: string;
  roleEn: string | null;
  photoAsset: PublicMediaAsset | null;
  termFromYear: string | null;
  /** Doc 49 §3: one-paragraph summary for the card. */
  briefAr: string | null;
  briefEn: string | null;
  /** Public because the admin entered them on this member's record. */
  phone: string | null;
  email: string | null;
  /**
   * Doc 51 §2: always true — every member has a profile page now. Kept on
   * the wire for one release so the live web keeps linking cards; dropped
   * once web PR F is live.
   * @deprecated
   */
  hasProfile: true;
}

/** Doc 49 §3.3: the profile page — the card plus the rendered body and the body it belongs to. */
export interface PublicBodyMemberDetail extends PublicBodyMember {
  /** Sanitised HTML rendered from Markdown. */
  bodyAr: string | null;
  bodyEn: string | null;
  governanceBody: { slug: string; nameAr: string; nameEn: string | null };
}

/** The list stays light: `body` is never on it, only whether there is one. */
export function toPublicBodyMember(member: BodyMember): PublicBodyMember {
  return {
    id: member.id,
    bodyId: member.bodyId,
    nameAr: member.nameAr,
    nameEn: member.nameEn,
    roleAr: member.roleAr,
    roleEn: member.roleEn,
    photoAsset: toPublicAsset(member.photoAsset),
    termFromYear: member.termFromYear,
    briefAr: member.briefAr,
    briefEn: member.briefEn,
    phone: member.phone,
    email: member.email,
    hasProfile: true,
  };
}

/** `render` is MarkdownService.render; `member.body` (the governance body relation) must be joined. */
export function toPublicBodyMemberDetail(member: BodyMember & { body: GovernanceBody }, render: (md: string | null) => string): PublicBodyMemberDetail {
  return {
    ...toPublicBodyMember(member),
    bodyAr: hasText(member.bodyAr) ? render(member.bodyAr) : null,
    bodyEn: hasText(member.bodyEn) ? render(member.bodyEn) : null,
    governanceBody: { slug: member.body.slug, nameAr: member.body.nameAr, nameEn: member.body.nameEn },
  };
}

/*
 * Doc 49: OpenAPI shapes for the member routes, listed as the API emits
 * them before LocaleInterceptor collapses `xAr`/`xEn` into `x`.
 */

@ApiSchema({ name: 'PublicBodyMember' })
export class PublicBodyMemberSchema implements PublicBodyMember {
  @ApiProperty()
  id: string;
  @ApiProperty()
  bodyId: string;
  @ApiProperty()
  nameAr: string;
  @ApiProperty({ type: String, nullable: true })
  nameEn: string | null;
  @ApiProperty({ description: 'Job title.' })
  roleAr: string;
  @ApiProperty({ type: String, nullable: true })
  roleEn: string | null;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true, description: 'Null: the web shows an initial avatar.' })
  photoAsset: PublicMediaAsset | null;
  @ApiProperty({ type: String, nullable: true })
  termFromYear: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 600 })
  briefAr: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 600 })
  briefEn: string | null;
  @ApiProperty({ type: String, nullable: true })
  phone: string | null;
  @ApiProperty({ type: String, nullable: true })
  email: string | null;
  @ApiProperty({ type: Boolean, deprecated: true, description: 'Doc 51 §2: always true — every member has a profile page. Dropped in a later release.' })
  hasProfile: true;
}

@ApiSchema({ name: 'PublicMemberBodyRef' })
export class PublicMemberBodyRefSchema {
  @ApiProperty()
  slug: string;
  @ApiProperty()
  nameAr: string;
  @ApiProperty({ type: String, nullable: true })
  nameEn: string | null;
}

@ApiSchema({ name: 'PublicBodyMemberDetail' })
export class PublicBodyMemberDetailSchema extends PublicBodyMemberSchema implements PublicBodyMemberDetail {
  @ApiProperty({ type: String, nullable: true, description: 'Sanitised HTML rendered from Markdown.' })
  bodyAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  bodyEn: string | null;
  @ApiProperty({ type: PublicMemberBodyRefSchema })
  governanceBody: { slug: string; nameAr: string; nameEn: string | null };
}

export interface PublicMeeting {
  id: string;
  bodyId: string;
  meetingNo: number;
  titleAr: string;
  titleEn: string | null;
  heldOn: string;
  venueAr: string | null;
  venueEn: string | null;
  attendeesCount: number;
  totalMembers: number;
  summaryAr: string | null;
  summaryEn: string | null;
  resolutionsAr: string | null;
  resolutionsEn: string | null;
  minutesAsset: PublicMediaAsset | null;
  /**
   * FR-V-02 (7.2): whether minutes are attached, for the *list* route,
   * which never joins `minutesAsset` (see below) — `minutesAsset` there is
   * always `null` whether or not a PDF actually exists, which satisfies the
   * declared `MediaAsset | null` shape while losing the one thing FR-V-02
   * asks the list to say. Derived from the FK column alone, so it needs no
   * join and leaks nothing; kept on the detail route too for consistency
   * (there it's redundant with `minutesAsset !== null`, which is fine).
   */
  hasMinutes: boolean;
  meetingYear: string;
}

/**
 * Used for both the list route (`minutesAsset` never joined there — stays
 * `null`, which still matches the declared `MediaAsset | null` shape) and
 * the detail route (joined, so it's actually populated).
 */
export function toPublicMeeting(meeting: Meeting): PublicMeeting {
  return {
    id: meeting.id,
    bodyId: meeting.bodyId,
    meetingNo: meeting.meetingNo,
    titleAr: meeting.titleAr,
    titleEn: meeting.titleEn,
    heldOn: meeting.heldOn,
    venueAr: meeting.venueAr,
    venueEn: meeting.venueEn,
    attendeesCount: meeting.attendeesCount,
    totalMembers: meeting.totalMembers,
    summaryAr: meeting.summaryAr,
    summaryEn: meeting.summaryEn,
    resolutionsAr: meeting.resolutionsAr,
    resolutionsEn: meeting.resolutionsEn,
    minutesAsset: toPublicAsset(meeting.minutesAsset),
    hasMinutes: meeting.minutesAssetId !== null,
    meetingYear: meeting.meetingYear,
  };
}

export interface PublicMeetingAttachment {
  id: string;
  meetingId: string;
  asset: PublicMediaAsset | null;
  captionAr: string | null;
  captionEn: string | null;
  sortOrder: number;
}

export function toPublicMeetingAttachment(attachment: MeetingAttachment): PublicMeetingAttachment {
  return {
    id: attachment.id,
    meetingId: attachment.meetingId,
    asset: toPublicAsset(attachment.asset),
    captionAr: attachment.captionAr,
    captionEn: attachment.captionEn,
    sortOrder: attachment.sortOrder,
  };
}

export interface PublicDocCategory {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  layout: DocCategoryLayout;
}

export function toPublicDocCategory(category: DocCategory): PublicDocCategory {
  return {
    id: category.id,
    slug: category.slug,
    nameAr: category.nameAr,
    nameEn: category.nameEn,
    layout: category.layout,
  };
}

/** Doc 51 §1.3: GET /governance/categories — one entry per published docs page, for the web's side-nav. */
export interface PublicDocCategoryItem {
  slug: string;
  nameAr: string;
  nameEn: string | null;
  layout: DocCategoryLayout;
  /** Published documents in this category — the same count /home reports. */
  count: number;
}

export function toPublicDocCategoryItem(category: DocCategory, count: number): PublicDocCategoryItem {
  return { slug: category.slug, nameAr: category.nameAr, nameEn: category.nameEn, layout: category.layout, count };
}

export interface PublicDocument {
  id: string;
  categoryId: string;
  titleAr: string;
  titleEn: string | null;
  year: string | null;
  version: string | null;
  effectiveOn: string | null;
  asset: PublicMediaAsset | null;
  downloadCount: number;
  sortOrder: number;
}

export function toPublicDocument(document: Document): PublicDocument {
  return {
    id: document.id,
    categoryId: document.categoryId,
    titleAr: document.titleAr,
    titleEn: document.titleEn,
    year: document.year,
    version: document.version,
    effectiveOn: document.effectiveOn,
    asset: toPublicAsset(document.asset),
    downloadCount: document.downloadCount,
    sortOrder: document.sortOrder,
  };
}

/** Doc 51 §2: GET /governance/member-ids — one entry per profile page, for sitemap.xml. */
export interface PublicMemberSitemapEntry {
  id: string;
  bodySlug: string;
  updatedAt: Date;
}

@ApiSchema({ name: 'PublicMemberSitemapEntry' })
export class PublicMemberSitemapEntrySchema implements PublicMemberSitemapEntry {
  @ApiProperty()
  id: string;
  @ApiProperty({ description: 'The governance body the member belongs to (assembly | board).' })
  bodySlug: string;
  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

/*
 * Doc 51 §1.3: OpenAPI shapes for the hub and the categories list, listed
 * as the API emits them before LocaleInterceptor collapses `xAr`/`xEn`.
 */

@ApiSchema({ name: 'PublicGovernanceBodyDetail' })
export class PublicGovernanceBodyDetailSchema implements PublicGovernanceBodyDetail {
  @ApiProperty()
  id: string;
  @ApiProperty({ description: 'assembly | board' })
  slug: string;
  @ApiProperty()
  nameAr: string;
  @ApiProperty({ type: String, nullable: true })
  nameEn: string | null;
  @ApiProperty({ type: String, nullable: true })
  descriptionAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  descriptionEn: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Sanitised HTML rendered from Markdown.' })
  introAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  introEn: string | null;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true })
  coverAsset: PublicMediaAsset | null;
}

@ApiSchema({ name: 'PublicBodyHubCounts' })
export class PublicBodyHubCountsSchema {
  @ApiProperty({ description: 'Published members of this body.' })
  members: number;
  @ApiProperty({ description: 'Published meetings of this body.' })
  meetings: number;
}

@ApiSchema({ name: 'PublicMeeting' })
export class PublicMeetingSchema implements PublicMeeting {
  @ApiProperty()
  id: string;
  @ApiProperty()
  bodyId: string;
  @ApiProperty()
  meetingNo: number;
  @ApiProperty()
  titleAr: string;
  @ApiProperty({ type: String, nullable: true })
  titleEn: string | null;
  @ApiProperty({ description: 'YYYY-MM-DD' })
  heldOn: string;
  @ApiProperty({ type: String, nullable: true })
  venueAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  venueEn: string | null;
  @ApiProperty()
  attendeesCount: number;
  @ApiProperty()
  totalMembers: number;
  @ApiProperty({ type: String, nullable: true })
  summaryAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  summaryEn: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Markdown source on lists; rendered HTML on GET /governance/meetings/:id only.' })
  resolutionsAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  resolutionsEn: string | null;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true, description: 'Always null on lists; use hasMinutes.' })
  minutesAsset: PublicMediaAsset | null;
  @ApiProperty()
  hasMinutes: boolean;
  @ApiProperty()
  meetingYear: string;
}

@ApiSchema({ name: 'PublicBodyHub' })
export class PublicBodyHubSchema implements PublicBodyHub {
  @ApiProperty({ type: PublicGovernanceBodyDetailSchema })
  body: PublicGovernanceBodyDetail;
  @ApiProperty({ type: PublicBodyHubCountsSchema })
  counts: { members: number; meetings: number };
  @ApiProperty({ type: [PublicBodyMemberSchema], description: 'The first 8 published members by sortOrder.' })
  members: PublicBodyMember[];
  @ApiProperty({ type: [PublicMeetingSchema], description: 'The latest 3 published meetings by heldOn.' })
  meetings: PublicMeeting[];
}

@ApiSchema({ name: 'PublicDocCategoryItem' })
export class PublicDocCategoryItemSchema implements PublicDocCategoryItem {
  @ApiProperty()
  slug: string;
  @ApiProperty()
  nameAr: string;
  @ApiProperty({ type: String, nullable: true })
  nameEn: string | null;
  @ApiProperty({ enum: ['by_year', 'by_order'] })
  layout: DocCategoryLayout;
  @ApiProperty({ description: 'Published documents in this category.' })
  count: number;
}
