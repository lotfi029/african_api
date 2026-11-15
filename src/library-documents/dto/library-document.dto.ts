import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** An absolute http(s) URL, or a site-relative path starting with a single "/". */
export const linkSchema = z
  .string()
  .max(2048)
  .refine((v) => /^https?:\/\/[^\s]+$/i.test(v) || /^\/(?!\/)[^\s]*$/.test(v), {
    message: 'Must be an http(s) URL or a path starting with "/"',
  });

export const createLibraryDocumentSchema = z
  .object({
    type: z.enum(['book', 'file']),
    titleAr: z.string().min(1).max(191),
    titleEn: z.string().max(191).nullable().optional(),
    descriptionAr: z.string().nullable().optional(),
    descriptionEn: z.string().nullable().optional(),
    authorAr: z.string().max(191).nullable().optional(),
    authorEn: z.string().max(191).nullable().optional(),
    languageCode: z.string().min(2).max(5).nullable().optional(),
    coverAssetId: z.string().nullable().optional(),
    fileAssetId: z.string().nullable().optional(),
    externalUrl: linkSchema.nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateLibraryDocumentSchema = createLibraryDocumentSchema.partial().extend({
  slug: z.string().min(1).max(191).optional(),
});

export class CreateLibraryDocumentDto extends createZodDto(createLibraryDocumentSchema) {}
export class UpdateLibraryDocumentDto extends createZodDto(updateLibraryDocumentSchema) {}
