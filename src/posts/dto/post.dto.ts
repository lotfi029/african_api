import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// `slug` and `createdBy` are never client-settable at create time — the
// controller derives them (generated slug, req.user.id). `slug` is exposed
// only on update, for an editor explicitly renaming a draft.
export const createPostSchema = z
  .object({
    titleAr: z.string().min(1).max(191),
    titleEn: z.string().max(191).nullable().optional(),
    excerptAr: z.string().nullable().optional(),
    excerptEn: z.string().nullable().optional(),
    bodyAr: z.string().nullable().optional(),
    bodyEn: z.string().nullable().optional(),
    coverAssetId: z.string().nullable().optional(),
    publishedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    isPublished: z.boolean().optional(),
    isFeatured: z.boolean().optional(),
  })
  .strict();

/** Doc 49: slugs a static `GET /news/<x>` route would shadow. */
export const RESERVED_POST_SLUGS: ReadonlySet<string> = new Set(['slugs']);

export const updatePostSchema = createPostSchema.partial().extend({
  slug: z
    .string()
    .min(1)
    .max(191)
    .refine((s) => !RESERVED_POST_SLUGS.has(s), { message: 'This slug is reserved' })
    .optional(),
});

export class CreatePostDto extends createZodDto(createPostSchema) {}
export class UpdatePostDto extends createZodDto(updatePostSchema) {}
