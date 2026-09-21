import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { DocCategory } from '../database/entities/doc-category.entity.js';
import { createDocCategorySchema, updateDocCategorySchema } from './dto/doc-category.dto.js';

@Controller('admin/doc-categories')
export class DocCategoriesController extends CrudController<DocCategory>({
  path: 'admin/doc-categories',
  entity: DocCategory,
  createDto: createDocCategorySchema,
  updateDto: updateDocCategorySchema,
  publishable: true,
  sortable: true,
  searchable: ['nameAr', 'nameEn'],
  extraPurgeTags: ['governance', 'home'], // 4.2: this collection's counts are on /home now
  label: (c) => c.nameAr,
}) {}
