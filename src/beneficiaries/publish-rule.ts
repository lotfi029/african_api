import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';

/**
 * docs/41 §3.5: a published beneficiary post must have text or at least one
 * attachment — otherwise its page shows nothing. Enforced from both sides:
 * the post controller (create/update/publish) and the attachments controller
 * (detaching the last attachment of a text-less published post).
 */
export function isBlank(text: string | null | undefined): boolean {
  return !text || text.trim().length === 0;
}

export function publishBlocked(): ProblemException {
  return new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'Add text or at least one attachment before publishing', { field: 'bodyAr' });
}

export function lastAttachmentBlocked(): ProblemException {
  return new ProblemException(
    409,
    ErrorCode.PUBLISH_BLOCKED,
    'Unpublish the post or add text before removing its last attachment',
    { field: 'attachments' },
  );
}
