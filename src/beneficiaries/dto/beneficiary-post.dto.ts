import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const optionalText = (max: number) => z.string().max(max).nullable().optional();

/** Lower-case words joined by single hyphens — the only shape generateUniqueSlug ever produces. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `GET /beneficiaries/slugs` is a literal route; a post with this slug would be unreachable behind it. */
export const RESERVED_SLUGS: readonly string[] = ['slugs'];

// `slug` and `createdBy` are never client-settable at create time — the
// controller derives them (generated slug, req.user.id). `slug` is exposed
// only on update, for an editor explicitly renaming a post.
export const createBeneficiaryPostSchema = z
  .object({
    titleAr: z.string().min(1).max(191),
    titleEn: optionalText(191),
    excerptAr: z.string().nullable().optional(),
    excerptEn: z.string().nullable().optional(),
    bodyAr: z.string().max(100_000).nullable().optional(),
    bodyEn: z.string().max(100_000).nullable().optional(),
    personNameAr: z.string().min(1).max(191),
    personNameEn: optionalText(191),
    personRoleAr: optionalText(191),
    personRoleEn: optionalText(191),
    countryAr: optionalText(191),
    countryEn: optionalText(191),
    programmeAr: optionalText(191),
    programmeEn: optionalText(191),
    rating: z.number().int().min(1).max(5).nullable().optional(),
    languageCode: z.string().min(1).max(5).nullable().optional(),
    coverAssetId: z.string().nullable().optional(),
    publishedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    isPublished: z.boolean().optional(),
    isFeatured: z.boolean().optional(),
  })
  .strict();

export const updateBeneficiaryPostSchema = createBeneficiaryPostSchema.partial().extend({
  slug: z
    .string()
    .min(1)
    .max(191)
    .regex(SLUG_PATTERN, 'Use lower-case letters, digits and single hyphens')
    .refine((s) => !RESERVED_SLUGS.includes(s), 'This slug is reserved')
    .optional(),
});

export class CreateBeneficiaryPostDto extends createZodDto(createBeneficiaryPostSchema) {}
export class UpdateBeneficiaryPostDto extends createZodDto(updateBeneficiaryPostSchema) {}

// Mirrors the CRUD kernel's own publish body; re-declared because the
// controller overrides `publish`, and an override loses the kernel's DTO class
// (and with it the validation pipe's schema).
export const publishBeneficiaryPostSchema = z.object({ isPublished: z.boolean().optional() }).strict();
export class PublishBeneficiaryPostDto extends createZodDto(publishBeneficiaryPostSchema) {}
