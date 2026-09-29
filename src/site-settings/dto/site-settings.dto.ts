import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// The hero CTA target is rendered as a link, so only https:// is accepted —
// `http:` and `javascript:` are rejected (docs/41 §1).
const ctaUrl = z.string().url().startsWith('https://').max(500).nullable().optional();

// `introSourceType` / `introEmbedUrl` are resolved server-side from
// `introSourceUrl` exactly like a library item (D-12) — never client-set.
export const updateSiteSettingsSchema = z
  .object({
    licenceNo: z.string().max(40).nullable().optional(),
    authorityAr: z.string().max(191).nullable().optional(),
    authorityEn: z.string().max(191).nullable().optional(),
    foundedYear: z
      .string()
      .regex(/^\d{4}$/)
      .nullable()
      .optional(),
    heroTitleAr: z.string().min(1).max(191).optional(),
    heroTitleEn: z.string().max(191).nullable().optional(),
    taglineAr: z.string().min(1).optional(),
    taglineEn: z.string().nullable().optional(),
    ctaLabelAr: z.string().max(120).nullable().optional(),
    ctaLabelEn: z.string().max(120).nullable().optional(),
    ctaUrlAr: ctaUrl,
    ctaUrlEn: ctaUrl,
    videoTitleAr: z.string().max(120).nullable().optional(),
    videoTitleEn: z.string().max(120).nullable().optional(),
    introSourceUrl: z.string().max(500).nullable().optional(),
    gateTitleAr: z.string().max(191).nullable().optional(),
    gateTitleEn: z.string().max(191).nullable().optional(),
    gateLedeAr: z.string().nullable().optional(),
    gateLedeEn: z.string().nullable().optional(),
  })
  .strict();

export class UpdateSiteSettingsDto extends createZodDto(updateSiteSettingsSchema) {}
