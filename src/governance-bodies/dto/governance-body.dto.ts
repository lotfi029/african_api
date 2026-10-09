import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { optionalText } from '../../common/zod/optional-text.js';

export const createGovernanceBodySchema = z
  .object({
    slug: z.string().min(1).max(64),
    nameAr: z.string().min(1).max(191),
    nameEn: z.string().max(191).nullable().optional(),
    descriptionAr: z.string().nullable().optional(),
    descriptionEn: z.string().nullable().optional(),
    // Doc 51 §1.2: the hub page (GET /governance/bodies/:slug). Markdown,
    // rendered and sanitised on read; an emptied field is stored as NULL.
    introAr: optionalText(20_000),
    introEn: optionalText(20_000),
    /** Alt text is enforced by the CRUD kernel's assertAltTextReady (any `*AssetId`). */
    coverAssetId: z.string().nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateGovernanceBodySchema = createGovernanceBodySchema.partial();

export class CreateGovernanceBodyDto extends createZodDto(createGovernanceBodySchema) {}
export class UpdateGovernanceBodyDto extends createZodDto(updateGovernanceBodySchema) {}
