import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createChannelSchema = z
  .object({
    type: z.enum(['phone', 'whatsapp', 'email', 'address', 'hours', 'social']),
    labelAr: z.string().min(1).max(120),
    labelEn: z.string().max(120).nullable().optional(),
    value: z.string().max(255).nullable().optional(),
    url: z.string().max(255).nullable().optional(),
    iconAssetId: z.string().nullable().optional(),
    isPublished: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export const updateChannelSchema = createChannelSchema.partial();

export class CreateChannelDto extends createZodDto(createChannelSchema) {}
export class UpdateChannelDto extends createZodDto(updateChannelSchema) {}
