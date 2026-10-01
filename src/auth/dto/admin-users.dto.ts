import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { passwordSchema } from '../password-policy.js';

const identity = {
  name: z.string().trim().min(1).max(120),
  // Stored lowercase; duplicates are compared case-insensitively anyway
  // (the column's collation is _ci).
  email: z.string().trim().toLowerCase().email().max(191),
  role: z.enum(['admin', 'editor']),
};

/**
 * Doc 49 §5.3: `POST /admin/users`. `password` mode creates a working
 * account; `invite` mode is exactly `POST /admin/auth/invite` (and
 * `.strict()` refuses a password sent with it).
 */
export const createUserSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('password'),
      ...identity,
      password: passwordSchema,
      /** Default true: the user picks their own password at first sign-in. */
      mustChangePassword: z.boolean().optional(),
      /** Send the `user_created` email (it never contains the password). Default false. */
      notify: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      mode: z.literal('invite'),
      ...identity,
    })
    .strict(),
]);

/** Doc 49 §5.3: `POST /admin/users/:id/password` — an admin sets another user's password. */
export const setUserPasswordSchema = z
  .object({
    password: passwordSchema,
    /** Default true. */
    mustChangePassword: z.boolean().optional(),
    /** Default true: sign the user out everywhere. */
    revokeSessions: z.boolean().optional(),
  })
  .strict();

export type CreateUserInput = z.infer<typeof createUserSchema>;
/**
 * A class can't extend a union type, so the DTO class carries the schema
 * (validation and OpenAPI `oneOf` come from it) and the controller reads
 * the body as CreateUserInput.
 */
export class CreateUserDto extends (createZodDto(createUserSchema) as unknown as new () => object) {}
export class SetUserPasswordDto extends createZodDto(setUserPasswordSchema) {}
