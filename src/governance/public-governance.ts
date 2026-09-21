import type { GovernanceBody } from '../database/entities/governance-body.entity.js';
import type { BodyMember } from '../database/entities/body-member.entity.js';
import type { Meeting } from '../database/entities/meeting.entity.js';
import type { MeetingAttachment } from '../database/entities/meeting-attachment.entity.js';
import type { DocCategory, DocCategoryLayout } from '../database/entities/doc-category.entity.js';
import type { Document } from '../database/entities/document.entity.js';
import { toPublicAsset, type PublicMediaAsset } from '../media/public-media-asset.js';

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
}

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
  };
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
