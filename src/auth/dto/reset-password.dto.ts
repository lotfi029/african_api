import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { passwordSchema } from '../password-policy.js';

export const resetPasswordSchema = z
  .object({
    password: passwordSchema,
  })
  .strict();

export class ResetPasswordDto extends createZodDto(resetPasswordSchema) {}
