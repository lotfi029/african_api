import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { GovernanceBody } from '../database/entities/governance-body.entity.js';
import { createGovernanceBodySchema, updateGovernanceBodySchema } from './dto/governance-body.dto.js';

/**
 * Only two rows in practice (assembly, board) with a fixed, hand-set `slug`
 * — unlike posts/products/library_items, nothing here auto-generates it.
 */
@Controller('admin/bodies')
export class GovernanceBodiesController extends CrudController<GovernanceBody>({
  path: 'admin/bodies',
  entity: GovernanceBody,
  createDto: createGovernanceBodySchema,
  updateDto: updateGovernanceBodySchema,
  publishable: true,
  sortable: true,
  searchable: ['nameAr', 'nameEn'],
  extraPurgeTags: ['governance', 'home'], // 4.2: this collection's counts are on /home now
  label: (b) => b.nameAr,
}) {}
