import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const caption = z.string().max(255).nullable().optional();

export const createBeneficiaryAttachmentSchema = z
  .object({
    assetId: z.string().min(1),
    captionAr: caption,
    captionEn: caption,
  })
  .strict();

export const updateBeneficiaryAttachmentSchema = z
  .object({
    captionAr: caption,
    captionEn: caption,
  })
  .strict();

// Same bare-array body as the CRUD kernel's `POST /reorder`.
export const reorderBeneficiaryAttachmentsSchema = z
  .array(z.object({ id: z.string().min(1), sortOrder: z.number().int() }).strict())
  .min(1)
  .max(50);

export class CreateBeneficiaryAttachmentDto extends createZodDto(createBeneficiaryAttachmentSchema) {}
export class UpdateBeneficiaryAttachmentDto extends createZodDto(updateBeneficiaryAttachmentSchema) {}
export class ReorderBeneficiaryAttachmentsDto extends createZodDto(reorderBeneficiaryAttachmentsSchema) {}
