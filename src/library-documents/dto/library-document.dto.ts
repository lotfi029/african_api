import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** An absolute http(s) URL, or a site-relative path starting with a single "/". */
export const linkSchema = z
  .string()
  .max(2048)
  .refine((v) => /^https?:\/\/[^\s]+$/i.test(v) || /^\/(?!\/)[^\s]*$/.test(v), {
    message: 'Must be an http(s) URL or a path starting with "/"',
  });

/**
 * A pasted link to one of our own uploads (`/files/<id>`) is refused: no
 * library row owns that asset, so /files serves it only to a signed-in admin
 * and every visitor gets 404 (the Nov 2026 "opens on desktop, not found on
 * the phone" report). The file has to be attached as the document's file.
 */
const externalUrlSchema = linkSchema.refine((v) => !/^\/files\//i.test(v), {
  message: 'Attach the uploaded file as the document file instead of linking to /files/…',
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
    externalUrl: externalUrlSchema.nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateLibraryDocumentSchema = createLibraryDocumentSchema.partial().extend({
  slug: z.string().min(1).max(191).optional(),
});

export class CreateLibraryDocumentDto extends createZodDto(createLibraryDocumentSchema) {}
export class UpdateLibraryDocumentDto extends createZodDto(updateLibraryDocumentSchema) {}
