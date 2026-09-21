import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { AboutItem } from '../database/entities/about-item.entity.js';
import { createAboutItemSchema, updateAboutItemSchema } from './dto/about-item.dto.js';

/** `?kind=goal|mission|value|feature` filters for free — kernel auto-filters any query key naming a real column. */
@Controller('admin/about-items')
export class AboutItemsController extends CrudController<AboutItem>({
  path: 'admin/about-items',
  entity: AboutItem,
  createDto: createAboutItemSchema,
  updateDto: updateAboutItemSchema,
  publishable: true,
  sortable: true,
  searchable: ['titleAr', 'titleEn'],
  extraPurgeTags: ['home'],
  label: (a) => a.titleAr,
}) {}
