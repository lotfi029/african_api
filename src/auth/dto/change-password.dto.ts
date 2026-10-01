import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { passwordSchema } from '../password-policy.js';

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: passwordSchema,
  })
  .strict();

export class ChangePasswordDto extends createZodDto(changePasswordSchema) {}
