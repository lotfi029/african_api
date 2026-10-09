import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createPartnerSchema = z
  .object({
    nameAr: z.string().min(1).max(191),
    nameEn: z.string().max(191).nullable().optional(),
    briefAr: z.string().max(255).nullable().optional(),
    briefEn: z.string().max(255).nullable().optional(),
    logoAssetId: z.string().nullable().optional(),
    url: z.string().max(255).nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updatePartnerSchema = createPartnerSchema.partial();

export class CreatePartnerDto extends createZodDto(createPartnerSchema) {}
export class UpdatePartnerDto extends createZodDto(updatePartnerSchema) {}
