import { promises as fs } from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { resolveStorageRoot } from '../config/storage-root.js';
import { readBuildInfo } from './build-info.js';
import { latestApplied, schemaState, type SchemaState } from './schema-version.js';

const SCHEMA_QUERY_TIMEOUT_MS = 2000;

@Injectable()
export class HealthService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async checkDatabase(): Promise<boolean> {
    try {
      // AFRICA-PERF-3.4: with the pool exhausted, an unbounded SELECT 1 made
      // /health/ready hang instead of reporting the database down (503).
      await withTimeout(this.dataSource.query('SELECT 1'), SCHEMA_QUERY_TIMEOUT_MS);
      return true;
    } catch {
      return false;
    }
  }

  commit(): string {
    return readBuildInfo().commit;
  }

  /**
   * AFRICA-PERF-1.3: whole megabytes, so a heap creeping toward its cap is
   * visible before the container's memory limit kills the process.
   */
  memory(): { rssMb: number; heapUsedMb: number; heapLimitMb: number } {
    const mb = (n: number) => Math.round(n / 1048576);
    const mem = process.memoryUsage();
    return { rssMb: mb(mem.rss), heapUsedMb: mb(mem.heapUsed), heapLimitMb: mb(v8.getHeapStatistics().heap_size_limit) };
  }

  /** AFRICA-FIX H5: the highest real migration recorded in schema_migrations, or null if the database can't be read. */
  async lastMigration(): Promise<string | null> {
    try {
      const rows = await withTimeout(this.dataSource.query<{ version: string }[]>('SELECT version FROM schema_migrations'), SCHEMA_QUERY_TIMEOUT_MS);
      return latestApplied(
        rows.map((r) => String(r.version)),
        readBuildInfo().devMigrations,
      );
    } catch {
      return null;
    }
  }

  /** `up`/`ahead`/`behind` against what this build expects; null when either side is unknown. */
  async schema(): Promise<{ state: SchemaState | null; applied: string | null; expected: string | null }> {
    const expected = readBuildInfo().expectedMigration;
    const applied = await this.lastMigration();
    return { state: applied === null ? null : schemaState(applied, expected), applied, expected };
  }

  /**
   * AFRICA-FIX H2: booleans only, never the path (readiness is public).
   * `absolute`: STORAGE_ROOT was configured as an absolute path.
   * `outsideBuilds`: it does not resolve into a Hostinger build folder.
   */
  storageLocation(): { absolute: boolean; outsideBuilds: boolean } {
    const info = resolveStorageRoot(this.env.STORAGE_ROOT);
    return { absolute: !info.configuredRelative, outsideBuilds: info.outsideBuilds };
  }

  /** Storage is "up" when STORAGE_ROOT exists (or can be created) and is writable. */
  async checkStorage(): Promise<boolean> {
    try {
      await fs.mkdir(this.env.STORAGE_ROOT, { recursive: true });
      const probe = path.join(this.env.STORAGE_ROOT, '.health-check');
      await fs.writeFile(probe, '');
      await fs.unlink(probe);
      return true;
    } catch {
      return false;
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
