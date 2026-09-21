import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Document } from '../database/entities/document.entity.js';
import { createDocumentSchema, updateDocumentSchema } from './dto/document.dto.js';

/** "Filter by category" (13-backend-build-plan.md P8) — `?categoryId=` filters for free. */
@Controller('admin/documents')
export class DocumentsController extends CrudController<Document>({
  path: 'admin/documents',
  entity: Document,
  createDto: createDocumentSchema,
  updateDto: updateDocumentSchema,
  publishable: true,
  sortable: true,
  searchable: ['titleAr', 'titleEn'],
  extraPurgeTags: ['governance', 'home'], // 4.2: this collection's counts are on /home now
  label: (d) => d.titleAr,
}) {}
