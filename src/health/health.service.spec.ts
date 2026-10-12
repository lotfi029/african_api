import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { HealthService } from './health.service.js';
import type { Env } from '../config/env.js';

describe('HealthService.memory (AFRICA-PERF-1.3)', () => {
  it('reports whole megabytes, with the heap limit above the heap in use', () => {
    const { rssMb, heapUsedMb, heapLimitMb } = new HealthService({} as DataSource, {} as Env).memory();
    for (const n of [rssMb, heapUsedMb, heapLimitMb]) {
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThan(0);
    }
    expect(heapLimitMb).toBeGreaterThanOrEqual(heapUsedMb);
  });
});
