import { Body, Controller, Param, Patch, Post as HttpPost, Req } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Post } from '../database/entities/post.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { generateUniqueSlug } from '../common/text/slugify.js';
import type { RequestContext } from '../common/request-context.js';
import { CreatePostDto, RESERVED_POST_SLUGS, UpdatePostDto, createPostSchema, updatePostSchema } from './dto/post.dto.js';

/** Doc 49 §1.3: no cover, no publish. The cover's alt text is enforced by assertAltTextReady when it's attached. */
function assertPublishable(p: Post): void {
  if (!p.coverAssetId) {
    throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'A cover image is required before publishing', {
      field: 'coverAssetId',
    });
  }
}

const BasePostsController = CrudController<Post>({
  path: 'admin/news',
  entity: Post,
  createDto: createPostSchema,
  updateDto: updatePostSchema,
  // No sort_order column (12-database.md) — the feed orders by published_on.
  publishable: true,
  searchable: ['titleAr', 'titleEn', 'excerptAr', 'excerptEn'],
  listOmit: ['bodyAr', 'bodyEn'],
  extraPurgeTags: ['home', 'news'],
  label: (p) => p.titleAr,
  // I-7: matches news.controller.ts's public `GET news/:slug`.
  redirectFrom: (p) => (p.slug ? `/news/${p.slug}` : null),
  publishRules: assertPublishable,
  // Doc 49: `create` never runs publishRules, so a post created straight
  // into the published state skipped the cover check. `update` is already
  // covered by the kernel's own I-4 publishRules call.
  validate: (p, _dto, ctx) => {
    if (ctx.isCreate && p.isPublished) assertPublishable(p);
  },
});

@Controller('admin/news')
export class PostsController extends BasePostsController {
  @HttpPost()
  override async create(@Body() dto: CreatePostDto, @Req() req: RequestContext): Promise<Post> {
    const slug = await generateUniqueSlug(this.repo, dto.titleEn, dto.titleAr, `post-${Date.now()}`, RESERVED_POST_SLUGS);
    return super.create({ ...dto, slug, createdBy: req.user!.id } as unknown as CreatePostDto, req);
  }

  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdatePostDto, @Req() req: RequestContext): Promise<Post> {
    if (dto.slug) {
      const existing = await this.repo.findOne({ where: { slug: dto.slug } });
      if (existing && existing.id !== id) {
        throw new ProblemException(409, ErrorCode.SLUG_TAKEN, 'That slug is already in use');
      }
    }
    return super.update(id, dto, req);
  }
}
