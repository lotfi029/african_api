import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Partner } from '../database/entities/partner.entity.js';
import { createPartnerSchema, updatePartnerSchema } from './dto/partner.dto.js';

@Controller('admin/partners')
export class PartnersController extends CrudController<Partner>({
  path: 'admin/partners',
  entity: Partner,
  createDto: createPartnerSchema,
  updateDto: updatePartnerSchema,
  publishable: true,
  sortable: true,
  searchable: ['nameAr', 'nameEn'],
  extraPurgeTags: ['home'],
  label: (p) => p.nameAr,
}) {}
