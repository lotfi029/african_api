import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { optionalText } from '../../common/zod/optional-text.js';

/** Doc 51 §3.2: slugs a static `GET /partners/<x>` route would shadow. */
export const RESERVED_PARTNER_SLUGS: ReadonlySet<string> = new Set(['slugs']);

/** Doc 51 §3.2: the slug shape the public route accepts (partners-public.controller.ts). */
export const PARTNER_SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Doc 51 §3.2: the partner's site, rendered as a link — http(s) only.
 * `''` (the admin form's empty field) is stored as NULL; a plain
 * `z.url()` would refuse it before any transform ran. Migration 015
 * normalised the stored values, so a re-sent existing URL always passes.
 */
const partnerUrl = z
  .string()
  .trim()
  .pipe(z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(255)]))
  .transform((v) => v || null)
  .nullable()
  .optional()
  // AFRICA-FIX 1.2d: the union/pipe above renders as a bare string in
  // openapi.json; say the rule in the schema itself.
  .describe('http(s) URL, at most 255 characters; an empty string is stored as null');

// `slug` is never client-settable at create time — the controller derives
// it (partners.controller.ts). It is exposed only on update.
export const createPartnerSchema = z
  .object({
    nameAr: z.string().trim().min(1).max(191),
    nameEn: z.string().max(191).nullable().optional(),
    // Doc 51 §3.2: the card's paragraph (600) and the detail page's body (Markdown).
    briefAr: optionalText(600),
    briefEn: optionalText(600),
    bodyAr: optionalText(20_000),
    bodyEn: optionalText(20_000),
    logoAssetId: z.string().nullable().optional(),
    url: partnerUrl,
    // Migration 024: the partners page group and the partnership's year.
    type: z.enum(['implementation', 'supporter', 'award']).optional(),
    year: z.number().int().min(1900).max(2100).nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
    // Doc 51 §3.1: placement — the landing page section and the partners page.
    showOnHome: z.boolean().optional(),
    showOnPage: z.boolean().optional(),
    homeSortOrder: z.number().int().optional(),
  })
  .strict();

export const updatePartnerSchema = createPartnerSchema.partial().extend({
  // AFRICA-FIX 1.2a: the admin form validates the trimmed value but sends
  // it as typed, so a stray space must not turn into a 400.
  slug: z
    .string()
    .trim()
    .max(191)
    .regex(PARTNER_SLUG_RE, { message: 'Lowercase letters, digits and single hyphens' })
    .refine((s) => !RESERVED_PARTNER_SLUGS.has(s), { message: 'This slug is reserved' })
    .optional(),
});

/** Doc 51 §3.3: POST /admin/partners/home-order — the landing page's order, first to last. */
export const partnerHomeOrderSchema = z
  .object({
    ids: z
      .array(z.string().regex(/^[1-9]\d{0,19}$/))
      .min(1)
      .max(500)
      .refine((ids) => new Set(ids).size === ids.length, { message: 'Each id once' }),
  })
  .strict();

export class CreatePartnerDto extends createZodDto(createPartnerSchema) {}
export class UpdatePartnerDto extends createZodDto(updatePartnerSchema) {}
export class PartnerHomeOrderDto extends createZodDto(partnerHomeOrderSchema) {}
