import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createMeetingAttachmentSchema = z
  .object({
    assetId: z.string().min(1),
    captionAr: z.string().max(255).nullable().optional(),
    captionEn: z.string().max(255).nullable().optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

export class CreateMeetingAttachmentDto extends createZodDto(createMeetingAttachmentSchema) {}
