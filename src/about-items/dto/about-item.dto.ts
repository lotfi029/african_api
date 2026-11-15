import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * FR-H-10 (7.1): the frontend's fixed icon set
 * (african_web/src/app/shared/ui/icon/icon.component.ts's `IconName`) —
 * kept as an enum here, not a DB check constraint, since the icon set is a
 * frontend UI concern that can grow without a migration. `play`/`pause` are
 * included for completeness (they're valid `IconName`s) even though they
 * read oddly for a "feature"; narrowing which of these an editor is
 * actually offered is a dashboard picker concern, not a validation one.
 */
export const ABOUT_ITEM_ICONS = [
  'audio', 'video', 'podcast', 'image', 'doc', 'users', 'cal', 'plan', 'chart',
  'shield', 'globe', 'mail', 'heart', 'gear', 'home', 'file', 'msg', 'grid', 'tag',
  'play', 'pause',
] as const;

export const createAboutItemSchema = z
  .object({
    kind: z.enum(['goal', 'mission', 'value', 'feature', 'vision']),
    icon: z.enum(ABOUT_ITEM_ICONS).nullable().optional(),
    titleAr: z.string().min(1).max(191),
    titleEn: z.string().max(191).nullable().optional(),
    bodyAr: z.string().nullable().optional(),
    bodyEn: z.string().nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateAboutItemSchema = createAboutItemSchema.partial();

export class CreateAboutItemDto extends createZodDto(createAboutItemSchema) {}
export class UpdateAboutItemDto extends createZodDto(updateAboutItemSchema) {}
