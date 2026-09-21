import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// `website` is a honeypot: a real visitor never sees or fills this field
// (hidden by CSS on the form); a bot that fills every input trips it.
// `formRenderedAt` is the client's own clock when the form was first shown —
// compared against arrival time for the minimum time-on-form check. Neither
// is persisted (P10 step 5).
export const contactSchema = z
  .object({
    fullName: z.string().min(1).max(191),
    email: z.string().email().max(191),
    phone: z.string().max(40).nullable().optional(),
    message: z.string().min(1).max(5000),
    website: z.string().max(255).optional(),
    formRenderedAt: z.number().int().positive(),
  })
  .strict();

export class ContactDto extends createZodDto(contactSchema) {}
