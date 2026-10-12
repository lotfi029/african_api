import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';

/** Running plus waiting. A request that would be the 4th gets a 503 to retry. */
export const MAX_PENDING_IMAGE_JOBS = 3;

// Module-level on purpose: the library module builds its own MediaService,
// and every instance must share this one slot.
let tail: Promise<unknown> = Promise.resolve();
let pending = 0;

/**
 * AFRICA-PERF-1.1: sharp work runs one job at a time. Each image is several
 * full decodes (sanitize, then three variants); two large uploads at once
 * could exceed the container's memory limit, and the kernel kills the
 * process without a log line. Only the CPU/memory work goes in a job — the
 * caller writes files and rows after it returns, so the slot is never held
 * for I/O.
 */
export function runImageJob<T>(job: () => Promise<T>): Promise<T> {
  if (pending >= MAX_PENDING_IMAGE_JOBS) {
    throw new ProblemException(503, ErrorCode.SERVICE_BUSY, 'Image processing is busy, try again in a moment');
  }
  pending++;
  // Run after the previous job whether it succeeded or failed.
  const run = tail.then(job, job).finally(() => {
    pending--;
  });
  tail = run.catch(() => undefined);
  return run;
}
