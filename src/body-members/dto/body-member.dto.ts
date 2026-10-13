import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { optionalText } from '../../common/zod/optional-text.js';

/** Doc 49 §3.2: digits, spaces, `+`, `(`, `)` and `-`, 6–30 characters. */
const PHONE_RE = /^\+?[0-9 ()-]{6,30}$/;
const emailCheck = z.email();

export const createBodyMemberSchema = z
  .object({
    bodyId: z.string().min(1),
    nameAr: z.string().trim().min(1).max(191),
    nameEn: z.string().max(191).nullable().optional(),
    roleAr: z.string().trim().min(1).max(120),
    roleEn: z.string().max(120).nullable().optional(),
    photoAssetId: z.string().nullable().optional(),
    /** 018: the org-chart position this member holds (admin/org-positions id), or null. */
    orgPositionId: z
      .string()
      .regex(/^\d+$/)
      .nullable()
      .optional(),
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
