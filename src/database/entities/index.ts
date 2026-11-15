import { User } from './user.entity.js';
import { Session } from './session.entity.js';
import { AuthToken } from './auth-token.entity.js';
import { MediaAsset } from './media-asset.entity.js';
import { MediaVariant } from './media-variant.entity.js';
import { SiteSettings } from './site-settings.entity.js';
import { Stat } from './stat.entity.js';
import { AboutItem } from './about-item.entity.js';
import { Post } from './post.entity.js';
import { Product } from './product.entity.js';
import { Partner } from './partner.entity.js';
import { Channel } from './channel.entity.js';
import { Language } from './language.entity.js';
import { LibraryItem } from './library-item.entity.js';
import { LibraryDocument } from './library-document.entity.js';
import { GovernanceBody } from './governance-body.entity.js';
import { BodyMember } from './body-member.entity.js';
import { Meeting } from './meeting.entity.js';
import { MeetingAttachment } from './meeting-attachment.entity.js';
import { DocCategory } from './doc-category.entity.js';
import { Document } from './document.entity.js';
import { ContactMessage } from './contact-message.entity.js';
import { Donation } from './donation.entity.js';
import { AuditLog } from './audit-log.entity.js';
import { Redirect } from './redirect.entity.js';
import { MailSettings } from './mail-settings.entity.js';
import { MailTemplate } from './mail-template.entity.js';
import { MailLog } from './mail-log.entity.js';
import { BeneficiaryPost } from './beneficiary-post.entity.js';
import { BeneficiaryPostAttachment } from './beneficiary-post-attachment.entity.js';
import { Licence } from './licence.entity.js';
import { OrgPosition } from './org-position.entity.js';

export {
  User,
  Session,
  AuthToken,
  MediaAsset,
  MediaVariant,
  SiteSettings,
  Stat,
  AboutItem,
  Post,
  Product,
  Partner,
  Channel,
  Language,
  LibraryItem,
  LibraryDocument,
  GovernanceBody,
  BodyMember,
  Meeting,
  MeetingAttachment,
  DocCategory,
  Document,
  ContactMessage,
  Donation,
  AuditLog,
  Redirect,
  MailSettings,
  MailTemplate,
  MailLog,
  BeneficiaryPost,
  BeneficiaryPostAttachment,
  Licence,
  OrgPosition,
};

/** All entities: 001_schema.sql's tables in its order, then later migrations' (006, 007, 010, 018, 021). */
export const entities = [
  User,
  Session,
  AuthToken,
  MediaAsset,
  MediaVariant,
  SiteSettings,
  Stat,
  AboutItem,
  Post,
  Product,
  Partner,
  Channel,
  Language,
  LibraryItem,
  GovernanceBody,
  BodyMember,
  Meeting,
  MeetingAttachment,
  DocCategory,
  Document,
  ContactMessage,
  Donation,
  AuditLog,
  Redirect,
  MailSettings,
  MailTemplate,
  MailLog,
  BeneficiaryPost,
  BeneficiaryPostAttachment,
  Licence,
  OrgPosition,
  LibraryDocument,
];
