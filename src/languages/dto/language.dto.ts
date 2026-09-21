import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createLanguageSchema = z
  .object({
    code: z.string().min(1).max(5),
    nameAr: z.string().min(1).max(120),
    nameEn: z.string().max(120).nullable().optional(),
    nativeName: z.string().min(1).max(120),
    direction: z.enum(['ltr', 'rtl']).optional(),
    url: z.string().max(255).nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateLanguageSchema = createLanguageSchema.partial();

export class CreateLanguageDto extends createZodDto(createLanguageSchema) {}
export class UpdateLanguageDto extends createZodDto(updateLanguageSchema) {}
