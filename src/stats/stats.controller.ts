import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Stat } from '../database/entities/stat.entity.js';
import { createStatSchema, updateStatSchema } from './dto/stat.dto.js';

@Controller('admin/stats')
export class StatsController extends CrudController<Stat>({
  path: 'admin/stats',
  entity: Stat,
  createDto: createStatSchema,
  updateDto: updateStatSchema,
  publishable: true,
  sortable: true,
  searchable: ['labelAr', 'labelEn'],
  extraPurgeTags: ['home'],
  label: (s) => s.labelAr,
}) {}
