/**
 * Machine error codes the Angular layer maps to an Arabic/English message
 * (11-architecture.md §3, 13-backend-build-plan.md P5).
 */
export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  ASSET_IN_USE: 'ASSET_IN_USE',
  RESOURCE_IN_USE: 'RESOURCE_IN_USE',
  ALT_TEXT_REQUIRED: 'ALT_TEXT_REQUIRED',
  LAST_ADMIN: 'LAST_ADMIN',
  SLUG_TAKEN: 'SLUG_TAKEN',
  PUBLISH_BLOCKED: 'PUBLISH_BLOCKED',
  /** docs/41: the file is already attached to this beneficiary post. */
  ATTACHMENT_EXISTS: 'ATTACHMENT_EXISTS',
  /** docs/41: the beneficiary post already has the maximum number of attachments. */
  ATTACHMENT_LIMIT: 'ATTACHMENT_LIMIT',
  /** Doc 45 §B1: a preview image can only be attached to a PDF asset. */
  PREVIEW_NOT_PDF: 'PREVIEW_NOT_PDF',
  /** Doc 45 §B2: the library item has no provider source to fetch a cover from (an image item, or no source URL). */
  COVER_NOT_REFRESHABLE: 'COVER_NOT_REFRESHABLE',
  /** Doc 45 §B2: the provider's artwork could not be downloaded; the item's cover is unchanged. */
  ARTWORK_UNAVAILABLE: 'ARTWORK_UNAVAILABLE',
  /** Doc 45 §E2: the primary licence can't be un-marked or deleted — make another licence primary first. */
  PRIMARY_REQUIRED: 'PRIMARY_REQUIRED',
  /** Doc 45 §E2: the licence number and authority come from the primary licence (Licences), not from site settings. */
  MANAGED_BY_LICENCE: 'MANAGED_BY_LICENCE',
  RATE_LIMITED: 'RATE_LIMITED',
  /** Doc 49 §5.2: the password breaks the shared policy; `rule` says which (repeated_char, contains_identity, common). */
  WEAK_PASSWORD: 'WEAK_PASSWORD',
  /** Doc 49 §5.3: another account already uses this email (compared case-insensitively). */
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  /** Doc 49 §5.3: resend-invite on an account that has already set its password. */
  ALREADY_ACTIVE: 'ALREADY_ACTIVE',
  /** Doc 49 §5.3: the account must change its password before using any other admin route. */
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  UNSUPPORTED_PROVIDER: 'UNSUPPORTED_PROVIDER',
  SOURCE_TYPE_MISMATCH: 'SOURCE_TYPE_MISMATCH',
  UNKNOWN_VARIABLE: 'UNKNOWN_VARIABLE',
  FEATURE_DISABLED: 'FEATURE_DISABLED',
  /** 7.3: distinct from FEATURE_DISABLED — the flag is on, but no payment provider is wired up yet. */
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  /** AFRICA-PERF-1.1: the image queue is full (503); the upload can be retried in a moment. */
  SERVICE_BUSY: 'SERVICE_BUSY',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
