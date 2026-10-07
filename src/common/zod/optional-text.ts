import { z } from 'zod';

/**
 * Doc 49 §3.2: optional text an admin may clear by emptying the field — the
 * value is trimmed and `''` is stored as NULL, never as an empty string, so
 * `hasProfile` and the web's "show this block" checks only test for null.
 * Shared since doc 51 (member profiles, governance body intros, partners).
 */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();
