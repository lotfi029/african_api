#!/usr/bin/env node
// AFRICA-FIX H5: runs as `postbuild`, after `nest build` has recreated dist/
// (nest-cli.json deleteOutDir), and writes dist/build-info.json. Hostinger
// runs the app with no git at runtime, so the commit and the migration the
// code expects are captured here, at build time.
//
//   commit             `git rev-parse --short=7 HEAD`, else $COMMIT_SHA, else "unknown"
//   expectedMigration  the highest-numbered .sql directly in migrations/
//   migrations         every .sql directly in migrations/
//   devMigrations      migrations/dev/*.sql — migrate.mjs records them under the
//                      same bare filename, so /health must know to skip them
import { execFileSync } from 'node:child_process';
import { readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function commit() {
  try {
    const sha = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    if (/^[0-9a-f]{7,}$/.test(sha)) return sha;
  } catch {
    // no git in this build environment
  }
  const fromEnv = (process.env.COMMIT_SHA ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(fromEnv) ? fromEnv.slice(0, 7).toLowerCase() : 'unknown';
}

function sqlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.sql'))
    .map((d) => d.name);
}

// Same rule as src/health/schema-version.ts: leading number, then full name.
function compare(a, b) {
  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  if (na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

const migrations = sqlFiles(path.join(root, 'migrations')).filter((n) => /^\d+/.test(n)).sort(compare);
const devMigrations = sqlFiles(path.join(root, 'migrations', 'dev')).sort(compare);
const info = {
  commit: commit(),
  builtAt: new Date().toISOString(),
  expectedMigration: migrations.at(-1) ?? null,
  migrations,
  devMigrations,
};
writeFileSync(path.join(root, 'dist', 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
console.log(`build-info: commit ${info.commit}, expects ${info.expectedMigration}`);
