import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// The hero CTA target is rendered as a link, so only https:// is accepted —
// `http:` and `javascript:` are rejected (docs/41 §1).
const ctaUrl = z.string().url().startsWith('https://').max(500).nullable().optional();

// Doc 45 §E4: the contact page's map point, with the bounds of ta3lom-api's
// OrgLocationDto. Numbers and a label only — the frontend builds the map from
// these; an embed URL or HTML is never accepted or stored.
export const locationSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    zoom: z.number().int().min(3).max(19),
    labelAr: z.string().trim().min(1).max(120),
    labelEn: z.string().trim().max(120).nullable().optional(),
    provider: z.enum(['osm', 'google']),
  })
  .strict();

export type SiteLocation = z.infer<typeof locationSchema>;

// `introSourceType` / `introEmbedUrl` are resolved server-side from
// `introSourceUrl` exactly like a library item (D-12) — never client-set.
export const updateSiteSettingsSchema = z
  .object({
    // Doc 45 §E2: refused while a primary licence exists, unless unchanged —
    // the primary licence writes these through (licences-admin.controller.ts).
    licenceNo: z.string().max(60).nullable().optional(),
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
    // 016: the hero video's thumbnail (an image asset with Arabic alt text); null clears it.
    introCoverAssetId: z.string().regex(/^\d+$/).nullable().optional(),
    gateTitleAr: z.string().max(191).nullable().optional(),
    gateTitleEn: z.string().max(191).nullable().optional(),
    gateLedeAr: z.string().nullable().optional(),
    gateLedeEn: z.string().nullable().optional(),
    location: locationSchema.nullable().optional(),
    // Doc 45 §E5: Markdown, rendered and sanitised when /home serves it.
    donateNoteAr: z.string().max(20000).nullable().optional(),
    donateNoteEn: z.string().max(20000).nullable().optional(),
    // Doc 51 §3.1: the landing page's partners section and the partners page intro (Markdown).
    partnersHomeLimit: z.number().int().min(1).max(24).optional(),
    partnersHomeStyle: z.enum(['logos', 'cards', 'spotlight']).optional(),
    partnersPageIntroAr: z.string().max(20000).nullable().optional(),
    partnersPageIntroEn: z.string().max(20000).nullable().optional(),
  })
  .strict();

export class UpdateSiteSettingsDto extends createZodDto(updateSiteSettingsSchema) {}
