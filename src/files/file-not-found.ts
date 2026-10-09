import { NotFoundException } from '@nestjs/common';

/**
 * AFRICA-FIX H1: `/files/:publicId[/:variant]` answers the same 404 for four
 * different faults. The response stays identical (problem+json, no-store,
 * via the global filter) so an outsider still can't tell a missing asset
 * from an unpublished one; only the log says which it was.
 *
 * - `file-missing`: the row exists but the file is not on disk under
 *   STORAGE_ROOT (the 1 Oct storage loss looked exactly like this).
 * - `variant-row-missing`: the asset exists but has no row for that variant.
 * - `asset-missing`: no asset with that public id.
 * - `publication-denied`: the asset is not publicly readable and the caller
 *   has no session.
 *
 * `/files/*` is public and unthrottled, so a scan of random UUIDs would
 * produce one `asset-missing` per request. Those two caller-side reasons
 * are never written in production; the logger there writes every level
 * (`RedactingJsonLogger` sets no `logLevels`), so `debug` alone would not
 * keep them out.
 */
export type FileNotFoundReason = 'file-missing' | 'variant-row-missing' | 'asset-missing' | 'publication-denied';

export interface FileNotFoundDetails {
  requestId: string | undefined;
  publicId: string;
  /** `original` for the original-file route. */
  variant: string;
  reason: FileNotFoundReason;
  /** Only for `file-missing`. */
  storageKey?: string;
}

export interface FileNotFoundLogger {
  warn(message: unknown, ...rest: unknown[]): void;
  debug(message: unknown, ...rest: unknown[]): void;
}

const OPERATOR_REASONS: ReadonlySet<FileNotFoundReason> = new Set(['file-missing', 'variant-row-missing']);

export function logFileNotFound(logger: FileNotFoundLogger, nodeEnv: string, details: FileNotFoundDetails): void {
  const entry: Record<string, unknown> = {
    event: 'file-not-found',
    requestId: details.requestId ?? null,
    publicId: details.publicId,
    variant: details.variant,
    reason: details.reason,
  };
  if (details.reason === 'file-missing' && details.storageKey !== undefined) entry.storageKey = details.storageKey;

  if (OPERATOR_REASONS.has(details.reason)) {
    logger.warn(entry);
  } else if (nodeEnv !== 'production') {
    logger.debug(entry);
  }
}

/** Logs the reason and returns the exact exception the routes threw before H1. */
export function fileNotFound(logger: FileNotFoundLogger, nodeEnv: string, details: FileNotFoundDetails): NotFoundException {
  logFileNotFound(logger, nodeEnv, details);
  return new NotFoundException();
}
