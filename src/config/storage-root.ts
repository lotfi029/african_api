import path from 'node:path';

/**
 * AFRICA-FIX H2 (DEPLOYMENT-HOSTINGER.md §1.2): Hostinger builds every deploy
 * into a fresh `hbuilds/versions/<uuid>/` and runs it from there. A relative
 * STORAGE_ROOT (the `./var/assets` default) therefore lands inside the build,
 * and every upload is orphaned by the next deploy. Nothing failed loudly when
 * that happened; this makes it visible at boot and on /health/ready.
 */
export interface StorageRootInfo {
  /** Where files are actually read and written (relative values resolve against the working directory). */
  absolutePath: string;
  /** The configured value was relative. */
  configuredRelative: boolean;
  /** The resolved path is not inside a Hostinger build folder. */
  outsideBuilds: boolean;
}

export function resolveStorageRoot(storageRoot: string, cwd: string = process.cwd()): StorageRootInfo {
  const configuredRelative = !path.isAbsolute(storageRoot);
  const absolutePath = path.resolve(cwd, storageRoot);
  const segments = absolutePath.split(/[\\/]+/);
  return { absolutePath, configuredRelative, outsideBuilds: !segments.includes('hbuilds') };
}

/** The production warning, or null when the root is fine. */
export function storageRootProblem(info: StorageRootInfo, nodeEnv: string): string | null {
  if (nodeEnv !== 'production') return null;
  if (!info.configuredRelative && info.outsideBuilds) return null;
  const why = info.configuredRelative ? 'is relative' : 'is inside a Hostinger build folder (/hbuilds/)';
  return `STORAGE_ROOT ${why}: uploads will be orphaned by the next deploy. Set an absolute path outside the build, see DEPLOYMENT-HOSTINGER.md §1.2.`;
}
