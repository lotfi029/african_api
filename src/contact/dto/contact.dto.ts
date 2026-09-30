import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Doc 45 §E3: keeps digits, `+` and single spaces — Arabic-Indic digits
 * become ASCII — so "٠٥٦ ١٦٨-٠٧٣٣" is stored as "056 1680733". Empty
 * after clean-up is no phone at all.
 */
function cleanPhone(raw: string): string | null {
  const ascii = raw.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf));
  return ascii.replace(/[^0-9+ ]/g, '').replace(/ {2,}/g, ' ').trim() || null;
}

export const CONTACT_MESSAGE_TYPES = ['enquiry', 'complaint', 'suggestion'] as const;

// `website` is a honeypot: a real visitor never sees or fills this field
// (hidden by CSS on the form); a bot that fills every input trips it.
// `formRenderedAt` is the client's own clock when the form was first shown —
// compared against arrival time for the minimum time-on-form check. Neither
// is persisted (P10 step 5).
export const contactSchema = z
  .object({
    fullName: z.string().min(1).max(191),
    email: z.string().email().max(191),
    phone: z.string().max(40).transform(cleanPhone).nullable().optional(),
    messageType: z.enum(CONTACT_MESSAGE_TYPES).default('enquiry'),
    message: z.string().min(1).max(5000),
    website: z.string().max(255).optional(),
    formRenderedAt: z.number().int().positive(),
  })
  .strict();

export class ContactDto extends createZodDto(contactSchema) {}
