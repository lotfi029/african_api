import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { createBodyMemberSchema, updateBodyMemberSchema } from './dto/body-member.dto.js';

/** "Nested under a body" (13-backend-build-plan.md P8) — `?bodyId=` filters for free via the kernel's automatic column filter. */
@Controller('admin/members')
export class BodyMembersController extends CrudController<BodyMember>({
  path: 'admin/members',
  entity: BodyMember,
  createDto: createBodyMemberSchema,
  updateDto: updateBodyMemberSchema,
  publishable: true,
  sortable: true,
  searchable: ['nameAr', 'nameEn', 'roleAr', 'roleEn'],
  extraPurgeTags: ['governance', 'home'], // 4.2: this collection's counts are on /home now
  label: (m) => m.nameAr,
}) {}
