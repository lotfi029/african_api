import { Controller, Get, Inject, Param, Query, Req, UseInterceptors } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { verifyPreviewToken } from '../auth/preview-token.util.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import { MarkdownService } from '../common/markdown/markdown.service.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { readPageLimit, readString } from '../common/query/list-params.js';
import type { RequestContext } from '../common/request-context.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { GovernanceBody } from '../database/entities/governance-body.entity.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { MeetingAttachment } from '../database/entities/meeting-attachment.entity.js';
import { DocCategory } from '../database/entities/doc-category.entity.js';
import { Document } from '../database/entities/document.entity.js';
import {
  toPublicGovernanceBody,
  toPublicBodyMember,
  toPublicBodyMemberDetail,
  PublicBodyMemberDetailSchema,
  type PublicBodyMemberDetail,
  toPublicMeeting,
  toPublicMeetingAttachment,
  toPublicDocCategory,
  toPublicDocument,
  toPublicGovernanceBodyDetail,
  toPublicDocCategoryItem,
  PublicBodyHubSchema,
  PublicDocCategoryItemSchema,
  PublicMemberSitemapEntrySchema,
  type PublicMemberSitemapEntry,
  type PublicBodyHub,
  type PublicDocCategoryItem,
} from './public-governance.js';

/** Doc 49 §3.3: a BIGINT UNSIGNED id; anything else is a 404 before it reaches the database. */
const MEMBER_ID_RE = /^[1-9]\d{0,19}$/;

/** Doc 51 §1.3: a slug as admins write them; anything else is a 404 before it reaches the database. */
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_MAX = 191;

/** Doc 51 §1.3: how much of each list the hub page shows; the full lists have their own routes. */
const HUB_MEMBERS = 8;
const HUB_MEETINGS = 3;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * Public read side of governance-bodies/body-members/meetings/documents —
 * all under one `/governance` prefix, one shared `governance` cache tag.
 * B1-1: skips the global throttle, same reasoning as
 * library-public.controller.ts.
 *
 * NFR-12 (7.6): `members`/`meetings`/`documents` now accept `?page=&limit=`
 * (H1's offset clamp included), each bounded well under NFR-12's stated
 * ceilings today. Deliberately additive, not a `{data,total,page,limit}`
 * rewrap: `governance.component.ts` in `african_web` already consumes
 * `{body, members}`/`{body, meetings}`/`{category, documents}` and is being
 * fixed in a parallel session — renaming those keys now would break a
 * contract someone else is actively building against. `total`/`page`/
 * `limit` are added as sibling fields instead, so the existing shape still
 * works untouched and the new fields are there for whenever the frontend
 * adopts them.
 */
@Controller('governance')
@SkipThrottle()
export class GovernanceController {
  constructor(
    @InjectRepository(GovernanceBody) private readonly bodyRepo: Repository<GovernanceBody>,
    @InjectRepository(BodyMember) private readonly memberRepo: Repository<BodyMember>,
    @InjectRepository(Meeting) private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingAttachment) private readonly attachmentRepo: Repository<MeetingAttachment>,
    @InjectRepository(DocCategory) private readonly categoryRepo: Repository<DocCategory>,
    @InjectRepository(Document) private readonly documentRepo: Repository<Document>,
    private readonly markdown: MarkdownService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Doc 51 §1.3: the hub page of one governance body (the General Assembly,
   * and the board for free — D2) — its intro and cover, published counts,
   * the first members and the latest meetings. A 404 unless the body is
   * published.
   */
  @ApiOkResponse({ type: PublicBodyHubSchema })
  @ApiNotFoundResponse({ description: 'Unknown or malformed slug, or the body is unpublished.' })
  @Public()
  @Get('bodies/:slug')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  @CacheKeyParams()
  async body(@Param('slug') slug: string): Promise<PublicBodyHub> {
    if (slug.length > SLUG_MAX || !SLUG_RE.test(slug)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    const body = await this.bodyRepo.findOne({ where: { slug, isPublished: true }, relations: { coverAsset: true } });
    if (!body) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    const where = { bodyId: body.id, isPublished: true };
    const [[members, memberCount], [meetings, meetingCount]] = await Promise.all([
      this.memberRepo.findAndCount({ where, order: { sortOrder: 'ASC', id: 'ASC' }, relations: { photoAsset: true }, take: HUB_MEMBERS }),
      this.meetingRepo.findAndCount({ where, order: { heldOn: 'DESC', id: 'DESC' }, take: HUB_MEETINGS }),
    ]);
    return {
      body: toPublicGovernanceBodyDetail(body, (md) => this.markdown.render(md)),
      counts: { members: memberCount, meetings: meetingCount },
      members: members.map(toPublicBodyMember),
      meetings: meetings.map(toPublicMeeting),
    };
  }

  /**
   * Doc 51 §1.3: every published docs page in page order, with its count of
   * published documents — the same filter `/home`'s governance counts use,
   * so the web's side-nav and the home numbers agree.
   */
  @ApiOkResponse({ type: [PublicDocCategoryItemSchema] })
  @Public()
  @Get('categories')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  @CacheKeyParams()
  async categories(): Promise<PublicDocCategoryItem[]> {
    const categories = await this.categoryRepo.find({ where: { isPublished: true }, order: { sortOrder: 'ASC', id: 'ASC' } });
    const counts: { categoryId: string; count: string }[] = await this.documentRepo
      .createQueryBuilder('d')
      .select('d.categoryId', 'categoryId')
      .addSelect('COUNT(*)', 'count')
      .where('d.isPublished = true')
      .groupBy('d.categoryId')
      .getRawMany();
    const countById = new Map(counts.map((c) => [String(c.categoryId), Number(c.count)]));
    return categories.map((c) => toPublicDocCategoryItem(c, countById.get(c.id) ?? 0));
  }

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @Public()
  @Get('bodies/:slug/members')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  @CacheKeyParams('page', 'limit')
  async members(@Param('slug') slug: string, @Query() query: Record<string, unknown>, @Req() req: RequestContext) {
    const body = await this.findPublishedBody(slug);
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    if (beyondMaxOffset) {
      // 30-backend-finishing-prompt.md §2.3: don't cache an empty page.
      req.skipCacheWrite = true;
      // §2.5 (task 5): report the real (filtered) total rather than 0 —
      // see audit.controller.ts's identical comment.
      const total = await this.memberRepo.count({ where: { bodyId: body.id, isPublished: true } });
      return { body: toPublicGovernanceBody(body), members: [], total, page, limit };
    }
    const [members, total] = await this.memberRepo.findAndCount({
      where: { bodyId: body.id, isPublished: true },
      order: { sortOrder: 'ASC' },
      relations: { photoAsset: true },
      skip: offset,
      take: limit,
    });
    return { body: toPublicGovernanceBody(body), members: members.map(toPublicBodyMember), total, page, limit };
  }

  /**
   * Doc 51 §2: every member profile page, for the web's sitemap.xml — a
   * member counts only while both it and its body are published, the same
   * rule as GET /governance/members/:id without a preview token.
   */
  @ApiOkResponse({ type: [PublicMemberSitemapEntrySchema] })
  @Public()
  @Get('member-ids')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  @CacheKeyParams()
  async memberIds(): Promise<PublicMemberSitemapEntry[]> {
    const rows: { id: string; bodySlug: string; updatedAt: Date }[] = await this.memberRepo
      .createQueryBuilder('m')
      .innerJoin('m.body', 'b')
      .select('m.id', 'id')
      .addSelect('b.slug', 'bodySlug')
      .addSelect('m.updatedAt', 'updatedAt')
      .where('m.isPublished = true')
      .andWhere('b.isPublished = true')
      .orderBy('m.id', 'ASC')
      .getRawMany();
    return rows.map((r) => ({ id: String(r.id), bodySlug: r.bodySlug, updatedAt: new Date(r.updatedAt) }));
  }

  /**
   * Doc 49 §3.3: one member's profile page — the card plus the rendered
   * body. A 404 unless the member and its governance body are both
   * published, or `?preview=` carries a token minted for this member
   * (`collection=body_members`), same as the meeting detail below.
   */
  @ApiQuery({ name: 'preview', required: false, type: String, description: 'FR-G-05: a token from GET /admin/preview-token?collection=body_members, lets this show an unpublished member.' })
  @ApiOkResponse({ type: PublicBodyMemberDetailSchema })
  @ApiNotFoundResponse({ description: 'Unknown or malformed id, or the member or its body is unpublished.' })
  @Public()
  @Get('members/:id')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  // `preview` bypasses the cache before the key is built (see
  // news.controller.ts's bySlug), so the key varies on the path alone.
  @CacheKeyParams()
  async member(@Param('id') id: string, @Query() query: Record<string, unknown>): Promise<PublicBodyMemberDetail> {
    if (!MEMBER_ID_RE.test(id)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    const member = await this.memberRepo.findOne({ where: { id }, relations: { photoAsset: true, body: true } });
    if (!member?.body || !this.isMemberVisible(member, query)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    return toPublicBodyMemberDetail(member as BodyMember & { body: GovernanceBody }, (md) => this.markdown.render(md));
  }

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @Public()
  @Get('bodies/:slug/meetings')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  @CacheKeyParams('page', 'limit')
  async meetings(@Param('slug') slug: string, @Query() query: Record<string, unknown>, @Req() req: RequestContext) {
    const body = await this.findPublishedBody(slug);
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    if (beyondMaxOffset) {
      // 30-backend-finishing-prompt.md §2.3: don't cache an empty page.
      req.skipCacheWrite = true;
      // §2.5 (task 5): report the real (filtered) total rather than 0 —
      // see audit.controller.ts's identical comment.
      const total = await this.meetingRepo.count({ where: { bodyId: body.id, isPublished: true } });
      return { body: toPublicGovernanceBody(body), meetings: [], total, page, limit };
    }
    const [meetings, total] = await this.meetingRepo.findAndCount({
      where: { bodyId: body.id, isPublished: true },
      order: { heldOn: 'DESC' },
      skip: offset,
      take: limit,
    });
    return { body: toPublicGovernanceBody(body), meetings: meetings.map(toPublicMeeting), total, page, limit };
  }

  @ApiQuery({ name: 'preview', required: false, type: String, description: 'FR-G-05: a token from GET /admin/preview-token, lets this show an unpublished row.' })
  @Public()
  @Get('meetings/:id')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  // 30-backend-finishing-prompt.md §2.3: `preview` bypasses the cache
  // entirely before this key is built — see news.controller.ts's bySlug.
  @CacheKeyParams()
  async meeting(@Param('id') id: string, @Query() query: Record<string, unknown>) {
    // B0-3: `body` was joined but never read beyond the join itself — the
    // frontend's Meeting type has no `body` field, so it's dropped along
    // with the projection rather than fetched and discarded.
    //
    // 7.8/FR-G-05: fetched without the isPublished filter, same reasoning
    // as news.controller.ts's bySlug — an unpublished row is a 404 unless
    // `?preview=` carries a token minted for this exact (collection, id).
    const meeting = await this.meetingRepo.findOne({
      where: { id },
      // `body` for isMeetingVisible only: a meeting of an unpublished body is hidden.
      relations: { minutesAsset: true, body: true },
    });
    if (!meeting || !this.isMeetingVisible(meeting, query)) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');

    // D-08: Markdown rendered and sanitised on read.
    meeting.resolutionsAr = meeting.resolutionsAr ? this.markdown.render(meeting.resolutionsAr) : null;
    meeting.resolutionsEn = meeting.resolutionsEn ? this.markdown.render(meeting.resolutionsEn) : null;

    const attachments = await this.attachmentRepo.find({
      where: { meetingId: meeting.id },
      order: { sortOrder: 'ASC' },
      relations: { asset: true },
    });

    return { meeting: toPublicMeeting(meeting), attachments: attachments.map(toPublicMeetingAttachment) };
  }

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @Public()
  @Get('documents/:category')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('governance')
  @CacheKeyParams('page', 'limit')
  async documents(@Param('category') categorySlug: string, @Query() query: Record<string, unknown>, @Req() req: RequestContext) {
    const category = await this.categoryRepo.findOne({ where: { slug: categorySlug, isPublished: true } });
    if (!category) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');

    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    if (beyondMaxOffset) {
      // 30-backend-finishing-prompt.md §2.3: don't cache an empty page.
      req.skipCacheWrite = true;
      // §2.5 (task 5): report the real (filtered) total rather than 0 —
      // see audit.controller.ts's identical comment.
      const total = await this.documentRepo.count({ where: { categoryId: category.id, isPublished: true } });
      return { category: toPublicDocCategory(category), documents: [], total, page, limit };
    }

    const [documents, total] = await this.documentRepo.findAndCount({
      where: { categoryId: category.id, isPublished: true },
      // by_year groups newest-first; by_order is the editor's own sequence.
      order: category.layout === 'by_year' ? { year: 'DESC', sortOrder: 'ASC' } : { sortOrder: 'ASC' },
      relations: { asset: true },
      skip: offset,
      take: limit,
    });

    return { category: toPublicDocCategory(category), documents: documents.map(toPublicDocument), total, page, limit };
  }

  private async findPublishedBody(slug: string): Promise<GovernanceBody> {
    const body = await this.bodyRepo.findOne({ where: { slug, isPublished: true } });
    if (!body) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    return body;
  }

  /** A preview token unlocks an unpublished member, and a member of an unpublished body. */
  private isMemberVisible(member: BodyMember, query: Record<string, unknown>): boolean {
    if (member.isPublished && member.body?.isPublished) return true;
    const token = readString(query, 'preview');
    return !!token && verifyPreviewToken(this.env.APP_ENCRYPTION_KEY, 'body_members', member.id, token);
  }

  /**
   * A preview token unlocks an unpublished meeting, and a meeting of an
   * unpublished body. Nov 2026 review: the body's flag was not checked, so a
   * draft body's published meeting (and its minutes) was public by id, while
   * the hub, the lists and the member pages all hid it.
   */
  private isMeetingVisible(meeting: Meeting, query: Record<string, unknown>): boolean {
    if (meeting.isPublished && meeting.body?.isPublished) return true;
    const token = readString(query, 'preview');
    return !!token && verifyPreviewToken(this.env.APP_ENCRYPTION_KEY, 'meetings', meeting.id, token);
  }
}
