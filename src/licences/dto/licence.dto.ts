import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** A calendar date, `YYYY-MM-DD` — what a DATE column stores and the page shows. */
const dateOnly = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'must be a date as YYYY-MM-DD');

// Same rules as ta3lom-api's CreateLicenseDto (doc 45 §E2), in zod.
export const createLicenceSchema = z
  .object({
    titleAr: z.string().trim().min(1).max(191),
    titleEn: z.string().max(191).nullable().optional(),
    number: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^\r\n]*$/, 'must be a single line'),
    issuerAr: z.string().max(191).nullable().optional(),
    issuerEn: z.string().max(191).nullable().optional(),
    issuedOn: dateOnly.nullable().optional(),
    expiresOn: dateOnly.nullable().optional(),
    assetId: z.string().nullable().optional(),
    isPrimary: z.boolean().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateLicenceSchema = createLicenceSchema.partial();

export class CreateLicenceDto extends createZodDto(createLicenceSchema) {}
export class UpdateLicenceDto extends createZodDto(updateLicenceSchema) {}

export const publishLicenceSchema = z.object({ isPublished: z.boolean().optional() }).strict();
export class PublishLicenceDto extends createZodDto(publishLicenceSchema) {}
