import { z } from 'zod';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';

/**
 * Doc 49 §5.2: the one password rule, used by every place a password is
 * chosen — accept-invite, reset-password, change-password, admin create and
 * admin set. Login (`min(1)`) and BOOTSTRAP_ADMIN_PASSWORD are deliberately
 * not checked here: an existing password keeps working until it is changed.
 *
 * Length is a zod rule (400 VALIDATION_FAILED, issue on the field). The
 * content rules need the account (email, name), so they run in the service
 * as `assertPasswordPolicy` (400 WEAK_PASSWORD with `rule`).
 *
 * No 72-byte limit (ta3lom's bcrypt check): passwords are hashed with
 * argon2id, which takes the whole input.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

export type PasswordRule = 'repeated_char' | 'contains_identity' | 'common';

/** Matched as a prefix of the lowercased password — `admin2026!`, `Password123` and `qwerty-qwerty` all fail. */
const COMMON_PREFIXES = ['password', 'passw0rd', 'p@ssw0rd', 'qwerty', 'azerty', 'admin', 'letmein', 'welcome', 'iloveyou', '12345678', '87654321', 'abc12345'];
/** Matched anywhere — the association's own names, which an attacker tries first. */
const SITE_NAMES = ['homeafrican', 'darafrica', 'africanhome'];
/** Shorter fragments of a name or email would reject too many unrelated passwords. */
const MIN_IDENTITY_FRAGMENT = 4;

function identityFragments(identity: { email?: string | null; name?: string | null }): string[] {
  const fragments: string[] = [];
  const local = identity.email?.split('@')[0]?.toLowerCase();
  if (local) fragments.push(local);
  const name = identity.name?.toLowerCase().trim();
  if (name) {
    fragments.push(name.replace(/\s+/g, ''));
    fragments.push(...name.split(/\s+/));
  }
  return fragments.filter((f) => f.length >= MIN_IDENTITY_FRAGMENT);
}

/** The first content rule `password` breaks, or null. */
export function passwordRuleViolation(password: string, identity: { email?: string | null; name?: string | null }): PasswordRule | null {
  const lower = password.toLowerCase();
  if (/^(.)\1*$/su.test(password)) return 'repeated_char';
  if (identityFragments(identity).some((f) => lower.includes(f))) return 'contains_identity';
  const compact = lower.replace(/[\s_.-]/g, '');
  if (COMMON_PREFIXES.some((p) => compact.startsWith(p)) || SITE_NAMES.some((n) => compact.includes(n))) return 'common';
  return null;
}

const RULE_MESSAGES: Record<PasswordRule, string> = {
  repeated_char: 'The password cannot be one repeated character',
  contains_identity: 'The password cannot contain your name or email',
  common: 'This password is too easy to guess',
};

/** Throws 400 WEAK_PASSWORD `{ field, rule }` when `password` breaks a content rule. */
export function assertPasswordPolicy(password: string, identity: { email?: string | null; name?: string | null }, field = 'password'): void {
  const rule = passwordRuleViolation(password, identity);
  if (rule) throw new ProblemException(400, ErrorCode.WEAK_PASSWORD, RULE_MESSAGES[rule], { field, rule });
}
