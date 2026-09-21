import { Body, Controller, Param, Patch, Post as HttpPost, Req } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Post } from '../database/entities/post.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { generateUniqueSlug } from '../common/text/slugify.js';
import type { RequestContext } from '../common/request-context.js';
import { CreatePostDto, UpdatePostDto, createPostSchema, updatePostSchema } from './dto/post.dto.js';

const BasePostsController = CrudController<Post>({
  path: 'admin/news',
  entity: Post,
  createDto: createPostSchema,
  updateDto: updatePostSchema,
  // No sort_order column (12-database.md) — the feed orders by published_on.
  publishable: true,
  searchable: ['titleAr', 'titleEn', 'excerptAr', 'excerptEn'],
  extraPurgeTags: ['home', 'news'],
  label: (p) => p.titleAr,
  // I-7: matches news.controller.ts's public `GET news/:slug`.
  redirectFrom: (p) => (p.slug ? `/news/${p.slug}` : null),
  publishRules: (p) => {
    if (!p.coverAssetId) {
      throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'A cover image is required before publishing', {
        field: 'coverAssetId',
      });
    }
  },
});

@Controller('admin/news')
export class PostsController extends BasePostsController {
  @HttpPost()
  override async create(@Body() dto: CreatePostDto, @Req() req: RequestContext): Promise<Post> {
    const slug = await generateUniqueSlug(this.repo, dto.titleEn, dto.titleAr, `post-${Date.now()}`);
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
