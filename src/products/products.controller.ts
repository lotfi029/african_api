import { Body, Controller, Param, Patch, Post, Req } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Product } from '../database/entities/product.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { generateUniqueSlug } from '../common/text/slugify.js';
import type { RequestContext } from '../common/request-context.js';
import { CreateProductDto, UpdateProductDto, createProductSchema, updateProductSchema } from './dto/product.dto.js';

const BaseProductsController = CrudController<Product>({
  path: 'admin/products',
  entity: Product,
  createDto: createProductSchema,
  updateDto: updateProductSchema,
  publishable: true,
  sortable: true,
  searchable: ['titleAr', 'titleEn', 'summaryAr', 'summaryEn'],
  extraPurgeTags: ['home'],
  label: (p) => p.titleAr,
  // I-7: no dedicated public products route exists yet (products currently
  // surface only through GET /home's aggregate) — this anticipates the
  // frontend's own `/products/:slug` convention (matches `posts`/`library`).
  redirectFrom: (p) => (p.slug ? `/products/${p.slug}` : null),
});

@Controller('admin/products')
export class ProductsController extends BaseProductsController {
  @Post()
  override async create(@Body() dto: CreateProductDto, @Req() req: RequestContext): Promise<Product> {
    const slug = await generateUniqueSlug(this.repo, dto.titleEn, dto.titleAr, `product-${Date.now()}`);
    return super.create({ ...dto, slug }, req);
  }

  // C4: no need to redeclare `reorder` here — the inherited `POST /reorder`
  // route is a different HTTP method from this override's `PATCH /:id`, so
  // it can never be shadowed by it, regardless of registration order.
  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdateProductDto, @Req() req: RequestContext): Promise<Product> {
    if (dto.slug) {
      const existing = await this.repo.findOne({ where: { slug: dto.slug } });
      if (existing && existing.id !== id) {
        throw new ProblemException(409, ErrorCode.SLUG_TAKEN, 'That slug is already in use');
      }
    }
    return super.update(id, dto, req);
  }
}
