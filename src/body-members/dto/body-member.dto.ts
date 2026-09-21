import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createBodyMemberSchema = z
  .object({
    bodyId: z.string().min(1),
    nameAr: z.string().min(1).max(191),
    nameEn: z.string().max(191).nullable().optional(),
    roleAr: z.string().min(1).max(120),
    roleEn: z.string().max(120).nullable().optional(),
    photoAssetId: z.string().nullable().optional(),
    termFromYear: z
      .string()
      .regex(/^\d{4}$/)
      .nullable()
      .optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateBodyMemberSchema = createBodyMemberSchema.partial();

export class CreateBodyMemberDto extends createZodDto(createBodyMemberSchema) {}
export class UpdateBodyMemberDto extends createZodDto(updateBodyMemberSchema) {}
