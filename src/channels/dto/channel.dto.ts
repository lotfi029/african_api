import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CHANNEL_ICONS } from '../channel-icons.js';

export const createChannelSchema = z
  .object({
    type: z.enum(['phone', 'whatsapp', 'email', 'address', 'hours', 'social']),
    labelAr: z.string().min(1).max(120),
    labelEn: z.string().max(120).nullable().optional(),
    /** phone/whatsapp: the number; email: the address; social: display text (handle or name); address/hours: free text. */
    value: z.string().max(255).nullable().optional(),
    /** social only (https). Ignored for phone/whatsapp/email (the link is built from `value`); must be empty for address/hours. */
    url: z.string().max(255).nullable().optional(),
    // Doc 49 §4: a key from CHANNEL_ICONS; null = the type's default.
    icon: z.enum(CHANNEL_ICONS).nullable().optional(),
    // Doc 49 §4.2: replaced by `icon`. Still accepted for one release so an
    // older admin build keeps saving; the admin no longer offers it.
    iconAssetId: z.string().nullable().optional().meta({ deprecated: true, description: 'Deprecated: use `icon`.' }),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateChannelSchema = createChannelSchema.partial();

/** Same body as the kernel's own publish route — redeclared because ChannelsController overrides `publish`. */
export const publishChannelSchema = z.object({ isPublished: z.boolean().optional() }).strict();

export class CreateChannelDto extends createZodDto(createChannelSchema) {}
export class UpdateChannelDto extends createZodDto(updateChannelSchema) {}
export class PublishChannelDto extends createZodDto(publishChannelSchema) {}
