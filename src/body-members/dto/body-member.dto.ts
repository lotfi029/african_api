import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** Doc 49 §3.2: digits, spaces, `+`, `(`, `)` and `-`, 6–30 characters. */
const PHONE_RE = /^\+?[0-9 ()-]{6,30}$/;
const emailCheck = z.email();

/**
 * Doc 49 §3.2: optional text an admin may clear by emptying the field — the
 * value is trimmed and `''` is stored as NULL, never as an empty string, so
 * `hasProfile` and the web's "show this block" checks only test for null.
 */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();

export const createBodyMemberSchema = z
  .object({
    bodyId: z.string().min(1),
    nameAr: z.string().trim().min(1).max(191),
    nameEn: z.string().max(191).nullable().optional(),
    roleAr: z.string().trim().min(1).max(120),
    roleEn: z.string().max(120).nullable().optional(),
    photoAssetId: z.string().nullable().optional(),
    termFromYear: z
      .string()
      .regex(/^\d{4}$/)
      .nullable()
      .optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
    // Doc 49 §3: the member profile.
    briefAr: optionalText(600),
    briefEn: optionalText(600),
    /** Markdown, rendered on GET /governance/members/:id. */
    bodyAr: optionalText(20_000),
    bodyEn: optionalText(20_000),
    // An empty field is cleared (NULL) before the format check, so the admin
    // form can always send what the input holds.
    phone: z
      .string()
      .trim()
      .refine((v) => v === '' || PHONE_RE.test(v), { message: 'Use digits, spaces, +, ( ) and - (6–30 characters)' })
      .transform((v) => v || null)
      .nullable()
      .optional(),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(190)
      .refine((v) => v === '' || emailCheck.safeParse(v).success, { message: 'Invalid email address' })
      .transform((v) => v || null)
      .nullable()
      .optional(),
  })
  .strict();

export const updateBodyMemberSchema = createBodyMemberSchema.partial();

export class CreateBodyMemberDto extends createZodDto(createBodyMemberSchema) {}
export class UpdateBodyMemberDto extends createZodDto(updateBodyMemberSchema) {}
