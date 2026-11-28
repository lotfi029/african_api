import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { GovernanceBody } from '../database/entities/governance-body.entity.js';
import { createGovernanceBodySchema, updateGovernanceBodySchema } from './dto/governance-body.dto.js';

/**
 * Only two rows in practice (assembly, board) with a fixed, hand-set `slug`
 * — unlike posts/products/library_items, nothing here auto-generates it.
 *
 * Doc 51 §1.2: `introAr/introEn` and `coverAssetId` feed the hub page
 * (GET /governance/bodies/:slug). The cover's alt text is checked by the
 * kernel's assertAltTextReady like every other `*AssetId` field.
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
  // 4.2: this collection's counts are on /home now. org_chart: publishing a
  // body shows or hides its members there, and deleting one cascades to them.
  extraPurgeTags: ['governance', 'home', 'org_chart'],
  label: (b) => b.nameAr,
}) {}
