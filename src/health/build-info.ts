import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** AFRICA-FIX H5: dist/build-info.json, written by scripts/write-build-info.mjs (postbuild). */
export interface BuildInfo {
  commit: string;
  expectedMigration: string | null;
  devMigrations: string[];
}

const UNKNOWN: BuildInfo = { commit: 'unknown', expectedMigration: null, devMigrations: [] };
let cached: BuildInfo | undefined;

/** This file compiles to dist/health/build-info.js, so the JSON sits one level up. */
export function readBuildInfo(file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'build-info.json')): BuildInfo {
  if (cached) return cached;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<BuildInfo>;
    cached = {
      commit: typeof raw.commit === 'string' && raw.commit ? raw.commit : 'unknown',
      expectedMigration: typeof raw.expectedMigration === 'string' ? raw.expectedMigration : null,
      devMigrations: Array.isArray(raw.devMigrations) ? raw.devMigrations.filter((v): v is string => typeof v === 'string') : [],
    };
  } catch {
    cached = UNKNOWN;
  }
  return cached;
}
