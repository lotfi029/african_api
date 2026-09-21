import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createGovernanceBodySchema = z
  .object({
    slug: z.string().min(1).max(64),
    nameAr: z.string().min(1).max(191),
    nameEn: z.string().max(191).nullable().optional(),
    descriptionAr: z.string().nullable().optional(),
    descriptionEn: z.string().nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateGovernanceBodySchema = createGovernanceBodySchema.partial();

export class CreateGovernanceBodyDto extends createZodDto(createGovernanceBodySchema) {}
export class UpdateGovernanceBodyDto extends createZodDto(updateGovernanceBodySchema) {}
