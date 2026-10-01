import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { passwordSchema } from '../password-policy.js';

export const acceptInviteSchema = z
  .object({
    password: passwordSchema,
  })
  .strict();

export class AcceptInviteDto extends createZodDto(acceptInviteSchema) {}
