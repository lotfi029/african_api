import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createProductSchema = z
  .object({
    titleAr: z.string().min(1).max(191),
    titleEn: z.string().max(191).nullable().optional(),
    summaryAr: z.string().nullable().optional(),
    summaryEn: z.string().nullable().optional(),
    // trap 6: DECIMAL travels as a string, never a JS number. NULL = donor chooses the amount.
    priceSar: z
      .string()
      .regex(/^\d{1,10}\.\d{2}$/)
      .nullable()
      .optional(),
    imageAssetId: z.string().nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateProductSchema = createProductSchema.partial().extend({
  slug: z.string().min(1).max(191).optional(),
});

export class CreateProductDto extends createZodDto(createProductSchema) {}
export class UpdateProductDto extends createZodDto(updateProductSchema) {}
