import type { Product } from '../database/entities/product.entity.js';
import type { Partner, PartnerType } from '../database/entities/partner.entity.js';
import type { SiteSettings } from '../database/entities/site-settings.entity.js';
import type { Stat } from '../database/entities/stat.entity.js';
import type { AboutItem, AboutItemKind } from '../database/entities/about-item.entity.js';
import type { Channel, ChannelType } from '../database/entities/channel.entity.js';
import type { Language, LanguageDirection } from '../database/entities/language.entity.js';
import type { ProviderSourceType } from '../database/entities/library-item.entity.js';
import { EMPTY_LIBRARY_COUNTS, type LibraryCounts } from '../languages/library-counts.js';
import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import { toPublicAsset, PublicMediaAssetSchema, type PublicMediaAsset } from '../media/public-media-asset.js';
import { buildChannelHref, publicIconFor, type ChannelIcon } from '../channels/channel-icons.js';
import { locationOf } from '../site-settings/site-location.js';
import type { SiteLocation } from '../site-settings/dto/site-settings.dto.js';

// B0-3: `products` has no public controller of its own (partners have one
// since doc 51: partners-public.controller.ts) — GET /home was the only
// anonymous route that read them, and it joined
// imageAsset/logoAsset and returned both wholesale. Same fix as the other
// B0-3 call sites: route the asset through toPublicAsset, drop isPublished/
// timestamps.

export interface PublicProduct {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  summaryAr: string | null;
  summaryEn: string | null;
  priceSar: string | null;
  /** Migration 020: where the work-field card leads (URL or site path), or null. */
  linkUrl: string | null;
  imageAsset: PublicMediaAsset | null;
  sortOrder: number;
}

export function toPublicProduct(product: Product): PublicProduct {
  return {
    id: product.id,
    slug: product.slug,
    titleAr: product.titleAr,
    titleEn: product.titleEn,
    summaryAr: product.summaryAr,
    summaryEn: product.summaryEn,
    priceSar: product.priceSar,
    linkUrl: product.linkUrl,
    imageAsset: toPublicAsset(product.imageAsset),
    sortOrder: product.sortOrder,
  };
}

/**
 * Doc 51 §3.4: the partner card — on /home and GET /partners. The
 * placement flags and homeSortOrder never reach the wire.
 */
export interface PublicPartner {
  id: string;
  /** The detail page: /partners/:slug. */
  slug: string;
  /** Migration 024: the partners page group. */
  type: PartnerType;
  /** Migration 024: the year the partnership started. */
  year: number | null;
  nameAr: string;
  nameEn: string | null;
  briefAr: string | null;
  briefEn: string | null;
  logoAsset: PublicMediaAsset | null;
  url: string | null;
  /** Whether the detail page has a body to show (the body itself is only on the detail route). */
  hasBody: boolean;
  /**
   * Kept for one release: the live web (and its check-contract.mjs) still
   * reads it. Lists are already in order; dropped once web PR G is live.
   * @deprecated
   */
  sortOrder: number;
}

const hasText = (v: string | null | undefined): boolean => !!v && v.trim() !== '';

export function toPublicPartner(partner: Partner): PublicPartner {
  return {
    id: partner.id,
    slug: partner.slug,
    type: partner.type ?? 'supporter',
    year: partner.year ?? null,
    nameAr: partner.nameAr,
    nameEn: partner.nameEn,
    briefAr: partner.briefAr,
    briefEn: partner.briefEn,
    logoAsset: toPublicAsset(partner.logoAsset),
    url: partner.url,
    hasBody: hasText(partner.bodyAr) || hasText(partner.bodyEn),
    sortOrder: partner.sortOrder,
  };
}

/** Doc 51 §3.4: a neighbour on the partners page, for the detail page's prev/next links. */
export interface PublicPartnerRef {
  slug: string;
  nameAr: string;
  nameEn: string | null;
}

export function toPublicPartnerRef(partner: Partner): PublicPartnerRef {
  return { slug: partner.slug, nameAr: partner.nameAr, nameEn: partner.nameEn };
}

/** Doc 51 §3.4: GET /partners/:slug — the card plus the rendered body and its neighbours on the partners page. */
export interface PublicPartnerDetail extends PublicPartner {
  /** Sanitised HTML rendered from Markdown; null when empty. */
  bodyAr: string | null;
  bodyEn: string | null;
  prev: PublicPartnerRef | null;
  next: PublicPartnerRef | null;
}

/** `render` is MarkdownService.render; `partner.logoAsset` must be joined. */
export function toPublicPartnerDetail(
  partner: Partner,
  render: (md: string | null) => string,
  prev: Partner | null,
  next: Partner | null,
): PublicPartnerDetail {
  return {
    ...toPublicPartner(partner),
    bodyAr: hasText(partner.bodyAr) ? render(partner.bodyAr) : null,
    bodyEn: hasText(partner.bodyEn) ? render(partner.bodyEn) : null,
    prev: prev ? toPublicPartnerRef(prev) : null,
    next: next ? toPublicPartnerRef(next) : null,
  };
}

/*
 * Doc 51 §3.4: OpenAPI shapes for the partners routes, listed as the API
 * emits them before LocaleInterceptor collapses `xAr`/`xEn` into `x`.
 */

@ApiSchema({ name: 'PublicPartner' })
export class PublicPartnerSchema implements PublicPartner {
  @ApiProperty()
  id: string;
  @ApiProperty({ description: 'The detail page: /partners/:slug.' })
  slug: string;
  @ApiProperty({ enum: ['implementation', 'supporter', 'award'], description: 'Migration 024: the partners page group.' })
  type: PartnerType;
  @ApiProperty({ type: Number, nullable: true, description: 'Migration 024: the year the partnership started.' })
  year: number | null;
  @ApiProperty()
  nameAr: string;
  @ApiProperty({ type: String, nullable: true })
  nameEn: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 600 })
  briefAr: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 600 })
  briefEn: string | null;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true })
  logoAsset: PublicMediaAsset | null;
  @ApiProperty({ type: String, nullable: true, description: 'An http(s) URL.' })
  url: string | null;
  @ApiProperty({ description: 'Whether GET /partners/:slug has a body to show.' })
  hasBody: boolean;
  @ApiProperty({ deprecated: true, description: 'Doc 51 §3.4: kept for one release; lists are already ordered.' })
  sortOrder: number;
}

@ApiSchema({ name: 'PublicPartnerRef' })
export class PublicPartnerRefSchema implements PublicPartnerRef {
  @ApiProperty()
  slug: string;
  @ApiProperty()
  nameAr: string;
  @ApiProperty({ type: String, nullable: true })
  nameEn: string | null;
}

@ApiSchema({ name: 'PublicPartnerDetail' })
export class PublicPartnerDetailSchema extends PublicPartnerSchema implements PublicPartnerDetail {
  @ApiProperty({ type: String, nullable: true, description: 'Sanitised HTML rendered from Markdown.' })
  bodyAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  bodyEn: string | null;
  @ApiProperty({ type: PublicPartnerRefSchema, nullable: true, description: 'The previous partner on the partners page.' })
  prev: PublicPartnerRef | null;
  @ApiProperty({ type: PublicPartnerRefSchema, nullable: true })
  next: PublicPartnerRef | null;
}

// 26-backend-code-review.md §2 LOW / Task 5.5: home.service.ts routed news,
// products, partners and library.latest through B0-3 projections but
// returned settings, stats, aboutItems, channels and languages raw — so
// isPublished, sortOrder (redundant, not sensitive), createdAt, updatedAt
// and site_settings.updatedBy (a bare user id) reached anonymous visitors.
// Nothing credential-class, since none of these five carry a joined User,
// but B0-3's whole point was that projections are the second layer
// everywhere, not just where an asset happens to be joined. Same drop list
// applied at languages-public.controller.ts.

export interface PublicSiteSettings {
  id: string;
  licenceNo: string | null;
  authorityAr: string | null;
  authorityEn: string | null;
  foundedYear: string | null;
  heroTitleAr: string;
  heroTitleEn: string | null;
  taglineAr: string;
  taglineEn: string | null;
  ctaLabelAr: string | null;
  ctaLabelEn: string | null;
  ctaUrlAr: string | null;
  ctaUrlEn: string | null;
  videoTitleAr: string | null;
  videoTitleEn: string | null;
  /** the hero video: resolved exactly like a library item (FR-H-02) */
  introSourceUrl: string | null;
  introSourceType: ProviderSourceType | null;
  introEmbedUrl: string | null;
  /** 016: the hero video's thumbnail (needs the `introCoverAsset` relation loaded), or null. */
  introCoverAsset: PublicMediaAsset | null;
  gateTitleAr: string | null;
  gateTitleEn: string | null;
  gateLedeAr: string | null;
  gateLedeEn: string | null;
  /** Doc 45 §E4: the contact page's map point (labelAr/labelEn collapse to `label`), or null until one is set. */
  location: SiteLocation | null;
  /** Doc 45 §E5: the donate page's "how to donate" text, as sanitised HTML (collapses to `donateNote`). */
  donateNoteAr: string | null;
  donateNoteEn: string | null;
}

/** Drops `updatedBy` (a bare user id — the one field here that comes closest to credential-class) and `updater`/`updatedAt`. */
export function toPublicSiteSettings(settings: SiteSettings, renderMarkdown: (markdown: string) => string): PublicSiteSettings {
  return {
    id: settings.id,
    licenceNo: settings.licenceNo,
    authorityAr: settings.authorityAr,
    authorityEn: settings.authorityEn,
    foundedYear: settings.foundedYear,
    heroTitleAr: settings.heroTitleAr,
    heroTitleEn: settings.heroTitleEn,
    taglineAr: settings.taglineAr,
    taglineEn: settings.taglineEn,
    ctaLabelAr: settings.ctaLabelAr,
    ctaLabelEn: settings.ctaLabelEn,
    ctaUrlAr: settings.ctaUrlAr,
    ctaUrlEn: settings.ctaUrlEn,
    videoTitleAr: settings.videoTitleAr,
    videoTitleEn: settings.videoTitleEn,
    introSourceUrl: settings.introSourceUrl,
    introSourceType: settings.introSourceType,
    introEmbedUrl: settings.introEmbedUrl,
    introCoverAsset: toPublicAsset(settings.introCoverAsset),
    gateTitleAr: settings.gateTitleAr,
    gateTitleEn: settings.gateTitleEn,
    gateLedeAr: settings.gateLedeAr,
    gateLedeEn: settings.gateLedeEn,
    location: locationOf(settings),
    donateNoteAr: settings.donateNoteAr?.trim() ? renderMarkdown(settings.donateNoteAr) : null,
    donateNoteEn: settings.donateNoteEn?.trim() ? renderMarkdown(settings.donateNoteEn) : null,
  };
}

export interface PublicStat {
  id: string;
  value: string;
  labelAr: string;
  labelEn: string | null;
  subAr: string | null;
  subEn: string | null;
  sortOrder: number;
}

export function toPublicStat(stat: Stat): PublicStat {
  return {
    id: stat.id,
    value: stat.value,
    labelAr: stat.labelAr,
    labelEn: stat.labelEn,
    subAr: stat.subAr,
    subEn: stat.subEn,
    sortOrder: stat.sortOrder,
  };
}

export interface PublicAboutItem {
  id: string;
  kind: AboutItemKind;
  /** FR-H-10 (7.1): a token from the frontend's fixed icon set; only meaningful for `kind: 'feature'`. */
  icon: string | null;
  titleAr: string;
  titleEn: string | null;
  bodyAr: string | null;
  bodyEn: string | null;
  sortOrder: number;
}

export function toPublicAboutItem(item: AboutItem): PublicAboutItem {
  return {
    id: item.id,
    kind: item.kind,
    icon: item.icon,
    titleAr: item.titleAr,
    titleEn: item.titleEn,
    bodyAr: item.bodyAr,
    bodyEn: item.bodyEn,
    sortOrder: item.sortOrder,
  };
}

export interface PublicChannel {
  id: string;
  type: ChannelType;
  labelAr: string;
  labelEn: string | null;
  value: string | null;
  /** The stored link, as before. Prefer `href`. */
  url: string | null;
  /** Doc 49 §4: always set — the stored key, or the type's default (defaultIconFor). */
  icon: ChannelIcon;
  /** Doc 49 §4.3: the link to render, built server-side (tel:, https://wa.me/, mailto:, the https social link); null for address and hours. */
  href: string | null;
  /**
   * Deprecated (doc 49 §4.2): replaced by `icon`, removed in a later release.
   * The raw FK, not a joined asset — nothing on `/home` joins `iconAsset`.
   */
  iconAssetId: string | null;
  sortOrder: number;
}

export function toPublicChannel(channel: Channel): PublicChannel {
  return {
    id: channel.id,
    type: channel.type,
    labelAr: channel.labelAr,
    labelEn: channel.labelEn,
    value: channel.value,
    url: channel.url,
    icon: publicIconFor(channel.type, channel.icon),
    href: buildChannelHref(channel),
    iconAssetId: channel.iconAssetId,
    sortOrder: channel.sortOrder,
  };
}

export interface PublicLanguage {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  nativeName: string;
  direction: LanguageDirection;
  url: string | null;
  sortOrder: number;
  /** docs/41 §2: published library items in this language, per type */
  libraryCounts: LibraryCounts;
}

export function toPublicLanguage(language: Language, libraryCounts?: LibraryCounts): PublicLanguage {
  return {
    id: language.id,
    code: language.code,
    nameAr: language.nameAr,
    nameEn: language.nameEn,
    nativeName: language.nativeName,
    direction: language.direction,
    url: language.url,
    sortOrder: language.sortOrder,
    libraryCounts: libraryCounts ?? { ...EMPTY_LIBRARY_COUNTS },
  };
}
