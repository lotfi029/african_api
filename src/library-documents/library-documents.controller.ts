import { Body, Controller, Param, Patch, Post, Req } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { generateUniqueSlug } from '../common/text/slugify.js';
import type { RequestContext } from '../common/request-context.js';
import { LibraryDocument } from '../database/entities/library-document.entity.js';
import {
  CreateLibraryDocumentDto,
  UpdateLibraryDocumentDto,
  createLibraryDocumentSchema,
  updateLibraryDocumentSchema,
} from './dto/library-document.dto.js';

/** A book or file is publishable once it points somewhere: an uploaded PDF or an external link. */
function assertHasTarget(doc: LibraryDocument): void {
  if (!doc.fileAssetId && !doc.externalUrl) {
    throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'Upload a PDF or add a link before publishing', {
      field: 'externalUrl',
    });
  }
}

const BaseLibraryDocumentsController = CrudController<LibraryDocument>({
  path: 'admin/library-documents',
  entity: LibraryDocument,
  createDto: createLibraryDocumentSchema,
  updateDto: updateLibraryDocumentSchema,
  publishable: true,
  sortable: true,
  searchable: ['titleAr', 'titleEn', 'authorAr', 'authorEn'],
  // `library` is the tag the public routes are served under; `home` because
  // /home carries the library's per-type counts; `languages` because
  // GET /languages counts books and files per language too.
  extraPurgeTags: ['home', 'library', 'languages'],
  label: (d) => d.titleAr,
  // A renamed published book/file keeps its old link working: the web page
  // is `library/doc/:slug` (african_web app.routes.ts), same as items above.
  redirectFrom: (d) => (d.slug ? `/library/doc/${d.slug}` : null),
  publishRules: assertHasTarget,
  validate: (merged, _dto, ctx) => {
    if (ctx.publishing) assertHasTarget(merged);
  },
});

/** `?type=book|file` filters for free — the kernel auto-filters any query key naming a real column. */
@Controller('admin/library-documents')
export class LibraryDocumentsController extends BaseLibraryDocumentsController {
  @Post()
  override async create(@Body() dto: CreateLibraryDocumentDto, @Req() req: RequestContext): Promise<LibraryDocument> {
    const slug = await generateUniqueSlug(this.repo, dto.titleEn, dto.titleAr, `${dto.type}-${Date.now()}`);
    return super.create({ ...dto, slug }, req);
  }

  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdateLibraryDocumentDto, @Req() req: RequestContext): Promise<LibraryDocument> {
    if (dto.slug) {
      const existing = await this.repo.findOne({ where: { slug: dto.slug } });
      if (existing && existing.id !== id) {
        throw new ProblemException(409, ErrorCode.SLUG_TAKEN, 'That slug is already in use');
      }
    }
    return super.update(id, dto, req);
  }
}
