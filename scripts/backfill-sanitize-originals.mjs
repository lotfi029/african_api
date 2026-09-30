#!/usr/bin/env node
// scripts/backfill-sanitize-originals.mjs — strips EXIF/XMP/ICC (GPS
// included) from image originals uploaded before the EXIF fix, and re-renders
// the WebP variants of photos that were stored sideways (doc 43 T6).
//
// Hostinger gives no usable Node over SSH, so this runs on a developer
// machine against a LOCAL COPY of the server's STORAGE_ROOT plus the remote
// database (DEPLOYMENT-HOSTINGER.md, "Backfilling image originals"):
//   1. hPanel File Manager: compress STORAGE_ROOT, download, unzip locally
//   2. npm run build
//   3. npm run media:backfill-sanitize -- --root <local copy>            dry run
//   4. CONFIRM_PROD_WRITE=yes npm run media:backfill-sanitize -- --root <local copy> --apply
//   5. upload the folder back straight away, then spot-check a few /files URLs
//
// `--root` is the folder that corresponds to STORAGE_ROOT on the server — the
// one whose `assets/YYYY/MM/…` paths match media_assets.storage_key.
//
// Dry run (default): lists every image original that still carries EXIF, XMP
// or ICC data or an EXIF orientation other than 1, with the bytes that would
// change. Reads files and SELECTs only.
//
// --apply (needs CONFIRM_PROD_WRITE=yes, because the database is written):
//   phase 1 rewrites every flagged file in place (same storage key, same
//     extension, atomically via a temp file + rename), plus the three WebP
//     variants where the orientation was not 1;
//   phase 2 updates media_assets size/width/height and media_variants
//     width/size, one transaction per asset.
// Files first: a crash between the phases leaves files whose bytes the
// database does not describe yet, which a re-run repairs (it also fixes any
// row whose size_bytes no longer matches its file). Upload the folder back as
// soon as it finishes — until then the database describes bytes the server
// does not have yet.
//
// Restartable: a second run finds nothing left to do.
//
// Credentials as for verify-production-041.mjs (scripts/lib/prod-env.mjs).

import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { connect, describeDbTarget, explainFatal, loadProdEnv, REPO_ROOT } from './lib/prod-env.mjs';
import { formatBytes } from './lib/orphan-assets.mjs';

const apply = process.argv.includes('--apply');
const rootArg = process.argv.indexOf('--root');
if (rootArg === -1 || !process.argv[rootArg + 1]) {
  console.error('Usage: backfill-sanitize-originals.mjs --root <local copy of STORAGE_ROOT> [--apply]');
  process.exit(1);
}
const ROOT = path.resolve(process.argv[rootArg + 1]);
if (apply && process.env.CONFIRM_PROD_WRITE !== 'yes') {
  // Checked before anything is touched, so files and database never diverge
  // because the second half was refused.
  console.error('--apply writes to the database named by DB_*; set CONFIRM_PROD_WRITE=yes to confirm.');
  process.exit(1);
}

async function loadPipeline() {
  const file = path.join(REPO_ROOT, 'dist', 'media', 'image-pipeline.js');
  try {
    return await import(pathToFileURL(file).href);
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    console.error('dist/media/image-pipeline.js not found — run `npm run build` first.');
    process.exit(1);
  }
}

/** Why an original still needs sanitising, or [] if it is already clean. */
function reasons(meta) {
  const why = [];
  if (meta.exif) why.push('EXIF');
  if (meta.xmp) why.push('XMP');
  if (meta.icc) why.push('ICC');
  if (meta.orientation && meta.orientation !== 1) why.push(`orientation ${meta.orientation}`);
  return why;
}

async function fileSize(file) {
  try {
    return (await stat(file)).size;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

async function writeAtomically(file, buffer) {
  const tmp = `${file}.backfill-tmp`;
  await writeFile(tmp, buffer);
  await rename(tmp, file);
}

async function main() {
  loadProdEnv();
  const { sanitizeImageOriginal, generateWebpVariants } = await loadPipeline();
  const { connection: db, version } = await connect();
  console.log(`backfill-sanitize-originals — ${apply ? 'APPLY' : 'dry run'}`);
  console.log(`  files:    ${ROOT}`);
  console.log(`  database: ${describeDbTarget()} (${version})`);

  try {
    const [assets] = await db.query(
      "SELECT id, public_id AS publicId, storage_key AS storageKey, size_bytes AS sizeBytes, width_px AS width, height_px AS height FROM media_assets WHERE kind = 'image' ORDER BY id",
    );
    const [variantRows] = await db.query(
      "SELECT v.id, v.asset_id AS assetId, v.label, v.storage_key AS storageKey, v.size_bytes AS sizeBytes, v.width_px AS width FROM media_variants v JOIN media_assets a ON a.id = v.asset_id WHERE a.kind = 'image'",
    );
    const variantsOf = new Map();
    for (const v of variantRows) variantsOf.set(String(v.assetId), [...(variantsOf.get(String(v.assetId)) ?? []), v]);

    const plan = []; // { asset, why, original, sanitized, variants, meta }
    const repairs = []; // rows whose size_bytes no longer matches the file on disk
    const missing = [];
    const unfixable = [];

    for (const asset of assets) {
      const file = path.join(ROOT, asset.storageKey);
      const size = await fileSize(file);
      if (size === null) {
        missing.push(asset.storageKey);
        continue;
      }
      const original = await readFile(file);
      const meta = await sharp(original, { pages: 1 }).metadata();
      const why = reasons(meta);
      if (why.length === 0) {
        if (size !== Number(asset.sizeBytes)) repairs.push({ table: 'media_assets', id: asset.id, key: asset.storageKey, from: Number(asset.sizeBytes), to: size });
        for (const v of variantsOf.get(String(asset.id)) ?? []) {
          const vSize = await fileSize(path.join(ROOT, v.storageKey));
          if (vSize !== null && vSize !== Number(v.sizeBytes)) repairs.push({ table: 'media_variants', id: v.id, key: v.storageKey, from: Number(v.sizeBytes), to: vSize });
        }
        continue;
      }

      const ext = path.extname(asset.storageKey).slice(1).toLowerCase();
      let sanitized;
      try {
        sanitized = await sanitizeImageOriginal(original, ext);
      } catch (err) {
        unfixable.push(`${asset.storageKey}: ${err.message}`);
        continue;
      }
      const after = await sharp(sanitized, { pages: 1 }).metadata();
      // Never write something a re-run would flag again: that would re-encode
      // (and lose quality) on every run instead of converging.
      if (reasons(after).length) {
        unfixable.push(`${asset.storageKey}: still carries ${reasons(after).join(', ')} after sanitising`);
        continue;
      }
      const reorient = (meta.orientation ?? 1) !== 1;
      const variants = reorient ? (await generateWebpVariants(sanitized)).variants : [];
      plan.push({ asset, why, original, sanitized, after, variants });
    }

    console.log(`\n${assets.length} image asset(s) checked.`);
    if (plan.length === 0) {
      console.log('Nothing to sanitise.');
    } else {
      const delta = plan.reduce((sum, p) => sum + p.sanitized.length - p.original.length, 0);
      console.log(`${plan.length} original(s) to sanitise (${delta >= 0 ? '+' : '-'}${formatBytes(Math.abs(delta))} in total):`);
      for (const p of plan) {
        console.log(
          `  #${p.asset.id} ${p.asset.storageKey} — ${p.why.join(', ')}; ${formatBytes(p.original.length)} -> ${formatBytes(p.sanitized.length)}` +
            (p.variants.length ? `; ${p.variants.length} variants re-rendered upright (${p.after.width}x${p.after.height})` : ''),
        );
      }
    }
    if (repairs.length) {
      console.log(`${repairs.length} row(s) whose size_bytes does not match the file (repaired by --apply):`);
      for (const r of repairs) console.log(`  ${r.table} #${r.id} ${r.key}: ${r.from} -> ${r.to}`);
    }
    if (missing.length) console.log(`${missing.length} original(s) not found under --root (skipped): ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', …' : ''}`);
    if (unfixable.length) console.log(`${unfixable.length} original(s) left alone:\n  ${unfixable.join('\n  ')}`);
    if (missing.length && missing.length === assets.length) {
      console.log('\nNo original was found at all — is --root the folder that corresponds to STORAGE_ROOT (the one containing assets/)?');
    }

    if (!apply) {
      if (plan.length || repairs.length) console.log('\nDry run — nothing written. Re-run with --apply (and CONFIRM_PROD_WRITE=yes) to fix.');
      return;
    }
    if (plan.length === 0 && repairs.length === 0) return;

    // Phase 1: files.
    for (const p of plan) {
      await writeAtomically(path.join(ROOT, p.asset.storageKey), p.sanitized);
      for (const v of p.variants) {
        const row = (variantsOf.get(String(p.asset.id)) ?? []).find((r) => r.label === v.label);
        if (row) await writeAtomically(path.join(ROOT, row.storageKey), v.buffer);
      }
    }
    console.log(`\nPhase 1: ${plan.length} original(s) rewritten.`);

    // Phase 2: database. checksum_sha256 is deliberately left as it is: dedup
    // is defined on the RAW upload's bytes (media.service.ts hashes the
    // buffer before sanitising it), so re-uploading the same original file
    // must still find this asset rather than create a second copy.
    for (const p of plan) {
      await db.beginTransaction();
      try {
        await db.query('UPDATE media_assets SET size_bytes = ?, width_px = ?, height_px = ? WHERE id = ?', [
          p.sanitized.length,
          p.after.width,
          p.after.height,
          p.asset.id,
        ]);
        for (const v of p.variants) {
          await db.query('UPDATE media_variants SET size_bytes = ?, width_px = ? WHERE asset_id = ? AND label = ?', [v.buffer.length, v.width, p.asset.id, v.label]);
        }
        await db.commit();
      } catch (err) {
        await db.rollback();
        throw err;
      }
    }
    for (const r of repairs) {
      await db.query(`UPDATE ${r.table} SET size_bytes = ? WHERE id = ?`, [r.to, r.id]);
    }
    console.log(`Phase 2: ${plan.length} asset row(s) updated${repairs.length ? `, ${repairs.length} size(s) repaired` : ''}.`);
    console.log(`\nUpload ${ROOT} back to STORAGE_ROOT now — the database already describes the new files.`);
  } finally {
    await db.end();
  }
}

await main().catch(explainFatal);
