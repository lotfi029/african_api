import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// `slug`, `sourceType`, `providerRef`, `embedUrl`, `providerTitle`,
// `fileAssetId`, `isAvailable`, `checkedAt`, `searchText`, `createdBy` are
// all system-derived — never part of the client-facing schema. `sourceUrl`
// is the one field an editor actually fills in (D-12); the resolver fills
// the rest at save time.
export const createLibraryItemSchema = z
  .object({
    type: z.enum(['audio', 'video', 'podcast', 'image']),
    titleAr: z.string().min(1).max(191),
    titleEn: z.string().max(191).nullable().optional(),
    nativeTitle: z.string().max(191).nullable().optional(),
    descriptionAr: z.string().nullable().optional(),
    descriptionEn: z.string().nullable().optional(),
    languageCode: z.string().min(1).max(5),
    presenterAr: z.string().max(191).nullable().optional(),
    presenterEn: z.string().max(191).nullable().optional(),
    seriesAr: z.string().max(191).nullable().optional(),
    seriesEn: z.string().max(191).nullable().optional(),
    episodeNo: z.number().int().nonnegative().nullable().optional(),
    durationSeconds: z.number().int().nonnegative().nullable().optional(),
    publishedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    /** Required for every type except `image`, where `coverAssetId` is set directly instead. */
    sourceUrl: z.string().max(500).nullable().optional(),
    /** Only meaningful for `type: 'image'` — otherwise auto-filled by the resolver. */
    coverAssetId: z.string().nullable().optional(),
    isPublished: z.boolean().optional(),
    isFeatured: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateLibraryItemSchema = createLibraryItemSchema.partial().extend({
  slug: z.string().min(1).max(191).optional(),
});

export const resolveLinkSchema = z.object({ url: z.string().min(1).max(500) }).strict();

export class CreateLibraryItemDto extends createZodDto(createLibraryItemSchema) {}
export class UpdateLibraryItemDto extends createZodDto(updateLibraryItemSchema) {}
export class ResolveLinkDto extends createZodDto(resolveLinkSchema) {}
