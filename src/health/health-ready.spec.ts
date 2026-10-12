import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { HealthService } from './health.service.js';
import type { Env } from '../config/env.js';

describe('HealthService.checkDatabase (AFRICA-PERF-3.4)', () => {
  it('reports the database down after 2 s instead of hanging when the query never returns', async () => {
    vi.useFakeTimers();
    const hanging = { query: () => new Promise(() => undefined) } as unknown as DataSource;
    const result = new HealthService(hanging, {} as Env).checkDatabase();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(result).resolves.toBe(false);
    vi.useRealTimers();
  });
});
