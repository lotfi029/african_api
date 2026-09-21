import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Language } from '../database/entities/language.entity.js';
import { createLanguageSchema, updateLanguageSchema } from './dto/language.dto.js';

@Controller('admin/languages')
export class LanguagesController extends CrudController<Language>({
  path: 'admin/languages',
  entity: Language,
  createDto: createLanguageSchema,
  updateDto: updateLanguageSchema,
  publishable: true,
  sortable: true,
  searchable: ['nameAr', 'nameEn', 'nativeName', 'code'],
  extraPurgeTags: ['home', 'languages'],
  label: (l) => l.nameAr,
}) {}
