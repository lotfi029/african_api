import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import { MarkdownService } from '../common/markdown/markdown.service.js';
import { Stat } from '../database/entities/stat.entity.js';
import { AboutItem, type AboutItemKind } from '../database/entities/about-item.entity.js';
import { Post } from '../database/entities/post.entity.js';
import { Product } from '../database/entities/product.entity.js';
import { Partner } from '../database/entities/partner.entity.js';
import { Channel } from '../database/entities/channel.entity.js';
import { Language } from '../database/entities/language.entity.js';
import { LibraryItem, type LibraryItemType } from '../database/entities/library-item.entity.js';
import { LIBRARY_DOCUMENT_TYPES, LibraryDocument, type LibraryDocumentType } from '../database/entities/library-document.entity.js';
import { Document } from '../database/entities/document.entity.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BeneficiaryCardsService } from '../beneficiaries/beneficiary-cards.service.js';
import { toPublicPost } from '../news/public-post.js';
import { toPublicLibraryItem } from '../library/public-library-item.js';
import {
  toPublicProduct,
  toPublicPartner,
  toPublicSiteSettings,
  toPublicStat,
  toPublicAboutItem,
  toPublicChannel,
  toPublicLanguage,
} from './public-home.js';
import { loadLibraryCounts } from '../languages/library-counts.js';

// 'vision' (migration 022): the /about/vision page — one headline statement plus pillars.
const ABOUT_KINDS: AboutItemKind[] = ['goal', 'mission', 'value', 'feature', 'vision'];
const LIBRARY_TYPES: LibraryItemType[] = ['audio', 'video', 'podcast', 'image'];
const NEWS_LATEST = 3;
const LIBRARY_LATEST = 6;
const BENEFICIARIES_LATEST = 3;

/** Doc 51 §3.5: settings.partnersHomeLimit is 1–24 (site-settings.dto.ts); 8 is the column default. */
const PARTNERS_HOME_MAX = 24;
const PARTNERS_HOME_DEFAULT = 8;

/**
 * Migration 023: puts the featured row (when there is one) first, followed
 * by the newest rows without it, capped at `limit`. With no featured row the
 * list is returned as it came, so nothing changes until an editor flags one.
 */
export function featuredFirst<T extends { id: string }>(lead: T | null, rows: T[], limit: number): T[] {
  if (!lead) return rows.slice(0, limit);
  return [lead, ...rows.filter((r) => r.id !== lead.id)].slice(0, limit);
}

/**
 * 30-backend-finishing-prompt.md §2.5 (task 5): these slugs are a
 * *frontend* contract, not a database one — `governance_bodies` and
 * `doc_categories` are both full CRUD kernel collections (`POST
 * /admin/bodies`, `POST /admin/doc-categories` both exist), so a third body
 * or fifth category is a normal editorial action, not a schema change.
 * They matter here only because `african_web/src/app/core/nav-data.ts`'s
 * `MEMBER_BODY_SLUGS`/`MEETING_BODY_SLUGS`/`DOCUMENT_CATEGORY_SLUGS` are the
 * fixed nav entries the current frontend renders a count next to — so
 * these are guaranteed present (at 0, if the body/category doesn't exist
 * or has no published rows) for that nav to always have something to read.
 * `getHome()` below still projects *every* slug the aggregate queries
 * return, not just these — a new body or category is counted, not
 * silently dropped, it simply has no dedicated nav entry to show up
 * against yet.
 */
const GOVERNANCE_BODY_SLUGS = ['assembly', 'board'] as const;
// Doc 51 §1.4: the register's eight pages, in page order (migration 014).
const DOC_CATEGORY_SLUGS = ['plans', 'strategic-plans', 'financial-reports', 'reports', 'policies', 'regulations', 'committees', 'governance'] as const;

@Injectable()
export class HomeService {
  constructor(
    @InjectRepository(SiteSettings) private readonly settingsRepo: Repository<SiteSettings>,
    @InjectRepository(Stat) private readonly statsRepo: Repository<Stat>,
    @InjectRepository(AboutItem) private readonly aboutRepo: Repository<AboutItem>,
    @InjectRepository(Post) private readonly postsRepo: Repository<Post>,
    @InjectRepository(Product) private readonly productsRepo: Repository<Product>,
    @InjectRepository(Partner) private readonly partnersRepo: Repository<Partner>,
    @InjectRepository(Channel) private readonly channelsRepo: Repository<Channel>,
    @InjectRepository(Language) private readonly languagesRepo: Repository<Language>,
    @InjectRepository(LibraryItem) private readonly libraryRepo: Repository<LibraryItem>,
    @InjectRepository(LibraryDocument) private readonly libraryDocumentRepo: Repository<LibraryDocument>,
    @InjectRepository(Document) private readonly documentRepo: Repository<Document>,
    @InjectRepository(Meeting) private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(BodyMember) private readonly bodyMemberRepo: Repository<BodyMember>,
    @InjectRepository(BeneficiaryPost) private readonly beneficiaryRepo: Repository<BeneficiaryPost>,
    private readonly beneficiaryCards: BeneficiaryCardsService,
    private readonly markdown: MarkdownService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * 11-architecture.md §3's one home payload. Ten single-table/aggregate
   * queries run in parallel — two over the build plan's "≤ 8 queries"
   * budget. Library's "counts per type" is a real `GROUP BY`, not a
   * reduce over a capped "latest N" sample — an approximation there would
   * silently under-report once the library passes whatever sample size was
   * chosen, which is a worse trade than one extra query. The other eight
   * (settings, stats, about_items, news, products, partners, channels,
   * languages) are each a genuinely separate table with its own columns;
   * merging any pair would need an ugly cross-schema UNION for a query
   * count that's paid once per cache TTL (D-10), not per visitor — not a
   * trade worth making for tables this small. Flagging the count rather
   * than forcing it to fit.
   */
  /**
   * The 3 newest featured posts; when none is featured, the 3 newest posts,
   * so the teaser is never empty just because nobody starred anything.
   */
  private async loadLatestBeneficiaries() {
    const find = (featuredOnly: boolean) =>
      this.beneficiaryRepo.find({
        where: featuredOnly ? { isPublished: true, isFeatured: true } : { isPublished: true },
        order: { publishedOn: 'DESC', id: 'DESC' },
        take: BENEFICIARIES_LATEST,
        relations: { coverAsset: true },
      });
    const featured = await find(true);
    return this.beneficiaryCards.cards(featured.length > 0 ? featured : await find(false));
  }

  async getHome() {
    const [
      settings,
      stats,
      aboutItems,
      latestNews,
      products,
      partners,
      partnersOnPage,
      channels,
      languages,
      languageLibraryCounts,
      libraryCountRows,
      libraryLatest,
      documentCountRows,
      memberCountRows,
      meetingCountRows,
      latestBeneficiaries,
      libraryDocumentCountRows,
    ] = await Promise.all([
      this.settingsRepo.findOne({ where: { id: '1' }, relations: { introCoverAsset: true } }),
      this.statsRepo.find({ where: { isPublished: true }, order: { sortOrder: 'ASC' } }),
      this.aboutRepo.find({ where: { isPublished: true }, order: { sortOrder: 'ASC' } }),
      // Migration 023: the newest featured post leads the home news (the
      // landing page's main card); the rest are the newest posts.
      Promise.all([
        this.postsRepo.findOne({ where: { isPublished: true, isFeatured: true }, order: { publishedOn: 'DESC', id: 'DESC' }, relations: { coverAsset: true } }),
        this.postsRepo.find({ where: { isPublished: true }, order: { publishedOn: 'DESC', id: 'DESC' }, take: NEWS_LATEST, relations: { coverAsset: true } }),
      ]).then(([lead, rows]) => featuredFirst(lead, rows, NEWS_LATEST)),
      // Featured work fields first (the main card), then the editor's order.
      this.productsRepo.find({ where: { isPublished: true }, order: { isFeatured: 'DESC', sortOrder: 'ASC', id: 'ASC' }, relations: { imageAsset: true } }),
      // Doc 51 §3.5: the landing page's own selection and order; capped
      // below by settings.partnersHomeLimit (≤ PARTNERS_HOME_MAX).
      this.partnersRepo.find({
        where: { isPublished: true, showOnHome: true },
        order: { homeSortOrder: 'ASC', id: 'ASC' },
        relations: { logoAsset: true },
        take: PARTNERS_HOME_MAX,
      }),
      this.partnersRepo.count({ where: { isPublished: true, showOnPage: true } }),
      this.channelsRepo.find({ where: { isPublished: true }, order: { sortOrder: 'ASC' } }),
      this.languagesRepo.find({ where: { isPublished: true }, order: { sortOrder: 'ASC' } }),
      // docs/41 §2: the home page's language strip reads its languages from here.
      loadLibraryCounts(this.libraryRepo, this.libraryDocumentRepo),
      this.libraryRepo
        .createQueryBuilder('i')
        .select('i.type', 'type')
        .addSelect('COUNT(*)', 'count')
        .where('i.isPublished = true')
        .groupBy('i.type')
        .getRawMany<{ type: LibraryItemType; count: string }>(),
      // Migration 023: the newest featured item is the library's main card.
      Promise.all([
        this.libraryRepo.findOne({ where: { isPublished: true, isFeatured: true }, order: { publishedOn: 'DESC', id: 'DESC' }, relations: { coverAsset: true } }),
        this.libraryRepo.find({ where: { isPublished: true }, order: { publishedOn: 'DESC', id: 'DESC' }, take: LIBRARY_LATEST, relations: { coverAsset: true } }),
      ]).then(([lead, rows]) => featuredFirst(lead, rows, LIBRARY_LATEST)),
      // 4.2/FR-H-01: the hero's third live figure (published governance
      // documents) — hero.component.ts previously summed this itself with
      // four extra forkJoin requests on the home page's critical path
      // because /home carried no aggregate. A document only counts once
      // its *category* is also published — matches
      // GovernanceController.documents()'s own gate (`findOne({ slug,
      // isPublished: true })` on the category before ever reading its
      // documents), so this figure never counts a document a visitor
      // couldn't actually reach.
      this.documentRepo
        .createQueryBuilder('d')
        .innerJoin('d.category', 'c')
        .select('c.slug', 'slug')
        .addSelect('COUNT(*)', 'count')
        .where('d.isPublished = true')
        .andWhere('c.isPublished = true')
        .groupBy('c.slug')
        .getRawMany<{ slug: string; count: string }>(),
      // 4.2/FR-V-07: governance side-nav counts, by body — the frontend's
      // SideNavEntry.count has had nothing to read since it was added.
      this.bodyMemberRepo
        .createQueryBuilder('m')
        .innerJoin('m.body', 'b')
        .select('b.slug', 'slug')
        .addSelect('COUNT(*)', 'count')
        .where('m.isPublished = true')
        .andWhere('b.isPublished = true')
        .groupBy('b.slug')
        .getRawMany<{ slug: string; count: string }>(),
      this.meetingRepo
        .createQueryBuilder('mt')
        .innerJoin('mt.body', 'b')
        .select('b.slug', 'slug')
        .addSelect('COUNT(*)', 'count')
        .where('mt.isPublished = true')
        .andWhere('b.isPublished = true')
        .groupBy('b.slug')
        .getRawMany<{ slug: string; count: string }>(),
      this.loadLatestBeneficiaries(),
      // Migration 021: «الكتب» / «الملفات» — counted alongside the four
      // link types so the library side nav can show all six.
      this.libraryDocumentRepo
        .createQueryBuilder('d')
        .select('d.type', 'type')
        .addSelect('COUNT(*)', 'count')
        .where('d.isPublished = true')
        .groupBy('d.type')
        .getRawMany<{ type: LibraryDocumentType; count: string }>(),
    ]);

    const publicAboutItems = aboutItems.map(toPublicAboutItem);
    const aboutItemsByKind = Object.fromEntries(ABOUT_KINDS.map((kind) => [kind, publicAboutItems.filter((i) => i.kind === kind)]));

    const countByType = new Map(libraryCountRows.map((r) => [r.type, Number(r.count)]));
    const docCountByType = new Map(libraryDocumentCountRows.map((r) => [r.type, Number(r.count)]));
    const libraryCounts = {
      ...Object.fromEntries(LIBRARY_TYPES.map((type) => [type, countByType.get(type) ?? 0])),
      ...Object.fromEntries(LIBRARY_DOCUMENT_TYPES.map((type) => [type, docCountByType.get(type) ?? 0])),
    };

    // 30-backend-finishing-prompt.md §2.5 (task 5): project every slug the
    // aggregate query actually returned (a fifth category, a third body),
    // then guarantee the frontend-contract slugs above are present at 0 —
    // never the other way around, which is what silently dropped a new
    // row's count before. `documentsTotal` sums *all* of them, so a
    // document under a category with no dedicated nav entry still counts
    // toward the hero's published-documents figure.
    const documentCountBySlug = new Map(documentCountRows.map((r) => [r.slug, Number(r.count)]));
    const documentsByCategory: Record<string, number> = Object.fromEntries(documentCountBySlug);
    for (const slug of DOC_CATEGORY_SLUGS) documentsByCategory[slug] ??= 0;
    const documentsTotal = [...documentCountBySlug.values()].reduce((a, b) => a + b, 0);

    const memberCountBySlug = new Map(memberCountRows.map((r) => [r.slug, Number(r.count)]));
    const meetingCountBySlug = new Map(meetingCountRows.map((r) => [r.slug, Number(r.count)]));
    const members: Record<string, number> = Object.fromEntries(memberCountBySlug);
    const meetings: Record<string, number> = Object.fromEntries(meetingCountBySlug);
    for (const slug of GOVERNANCE_BODY_SLUGS) {
      members[slug] ??= 0;
      meetings[slug] ??= 0;
    }

    return {
      // `settings` can be null only if 002_seed.sql's singleton row was
      // never applied (site-settings.controller.ts throws a genuine 500 on
      // the admin side for the same case) — not a state a normal deploy
      // reaches, but toPublicSiteSettings assumes a real row.
      settings: settings ? toPublicSiteSettings(settings, (md) => this.markdown.render(md)) : null,
      stats: stats.map(toPublicStat),
      aboutItems: aboutItemsByKind,
      // B0-3: these four all join a MediaAsset relation (coverAsset/
      // imageAsset/logoAsset) — routed through the shared projections so
      // storageKey/checksumSha256/uploadedBy/originalName never reach this
      // anonymous, cached route.
      news: latestNews.map((p) => toPublicPost(p, (md, max) => this.markdown.toPlainText(md, max))),
      // docs/41 §3.8: the home teaser rides on this payload so it costs the
      // SSR server no extra round trip. Purged by every beneficiary write
      // (the `home` tag).
      beneficiaries: { latest: latestBeneficiaries },
      products: products.map(toPublicProduct),
      partners: partners.slice(0, settings?.partnersHomeLimit ?? PARTNERS_HOME_DEFAULT).map(toPublicPartner),
      // Doc 51 §3.5: `total` (the partners page's count) drives "View all
      // partners"; `style` picks logos vs cards.
      partnersMeta: { total: partnersOnPage, style: settings?.partnersHomeStyle ?? 'cards' },
      channels: channels.map(toPublicChannel),
      languages: languages.map((l) => toPublicLanguage(l, languageLibraryCounts.get(l.code))),
      library: {
        counts: libraryCounts,
        latest: libraryLatest.map(toPublicLibraryItem),
      },
      governance: {
        documents: { total: documentsTotal, byCategory: documentsByCategory },
        members,
        meetings,
      },
      // FR-D-05 (7.3): lets the client hide the donate action by the same
      // switch the server enforces, instead of a hardcoded client-side
      // flag — every page already fetches this payload, so it costs
      // nothing extra to expose.
      features: {
        donations: this.env.FEATURE_DONATIONS,
      },
    };
  }
}
