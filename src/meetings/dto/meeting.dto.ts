import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// `meetingYear` is a STORED GENERATED column (12-database.md §3.6) — never
// client-settable, computed by MySQL from `heldOn`.
export const createMeetingSchema = z
  .object({
    bodyId: z.string().min(1),
    meetingNo: z.number().int().positive(),
    titleAr: z.string().min(1).max(191),
    titleEn: z.string().max(191).nullable().optional(),
    heldOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    venueAr: z.string().max(191).nullable().optional(),
    venueEn: z.string().max(191).nullable().optional(),
    attendeesCount: z.number().int().nonnegative().optional(),
    totalMembers: z.number().int().nonnegative().optional(),
    summaryAr: z.string().nullable().optional(),
    summaryEn: z.string().nullable().optional(),
    resolutionsAr: z.string().nullable().optional(),
    resolutionsEn: z.string().nullable().optional(),
    minutesAssetId: z.string().nullable().optional(),
    isPublished: z.boolean().optional(),
  })
  .strict();

export const updateMeetingSchema = createMeetingSchema.partial();

export class CreateMeetingDto extends createZodDto(createMeetingSchema) {}
export class UpdateMeetingDto extends createZodDto(updateMeetingSchema) {}
