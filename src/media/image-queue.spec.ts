import { describe, expect, it } from 'vitest';
import { MAX_PENDING_IMAGE_JOBS, runImageJob } from './image-queue.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('runImageJob (AFRICA-PERF-1.1)', () => {
  it('runs one job at a time, in arrival order', async () => {
    const order: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const job = (name: string) => async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      order.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, 5));
      order.push(`end ${name}`);
      running--;
      return name;
    };
    const results = await Promise.all([runImageJob(job('a')), runImageJob(job('b')), runImageJob(job('c'))]);
    expect(results).toEqual(['a', 'b', 'c']);
    expect(maxRunning).toBe(1);
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it(`refuses a job with a 503 SERVICE_BUSY when ${MAX_PENDING_IMAGE_JOBS} are already pending`, async () => {
    const gate = deferred();
    const held = Array.from({ length: MAX_PENDING_IMAGE_JOBS }, () => runImageJob(() => gate.promise));
    let refused: unknown;
    try {
      await runImageJob(async () => 'too many');
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(ProblemException);
    expect((refused as ProblemException).getStatus()).toBe(503);
    expect((refused as ProblemException).code).toBe('SERVICE_BUSY');
    gate.resolve();
    await Promise.all(held);
    // Slots are released once the jobs finish.
    await expect(runImageJob(async () => 'ok')).resolves.toBe('ok');
  });

  it('a failing job rejects its own caller and does not block the next one', async () => {
    const failing = runImageJob(async () => {
      throw new Error('decode failed');
    });
    const next = runImageJob(async () => 'next');
    await expect(failing).rejects.toThrow('decode failed');
    await expect(next).resolves.toBe('next');
  });
});
