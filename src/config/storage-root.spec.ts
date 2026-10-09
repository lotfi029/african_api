import { describe, expect, it } from 'vitest';
import { resolveStorageRoot, storageRootProblem } from './storage-root.js';

const BUILD = '/home/u1/domains/api.example.org/hbuilds/versions/abc/nodejs';

describe('resolveStorageRoot (H2)', () => {
  it('resolves a relative root against the working directory, inside the build', () => {
    const info = resolveStorageRoot('./var/assets', BUILD);
    expect(info).toEqual({ absolutePath: `${BUILD}/var/assets`, configuredRelative: true, outsideBuilds: false });
  });

  it('accepts an absolute root outside the build', () => {
    const info = resolveStorageRoot('/home/u1/domains/api.example.org/storage/assets', BUILD);
    expect(info).toEqual({ absolutePath: '/home/u1/domains/api.example.org/storage/assets', configuredRelative: false, outsideBuilds: true });
  });

  it('flags an absolute root that points into hbuilds', () => {
    expect(resolveStorageRoot(`${BUILD}/var/assets`, '/').outsideBuilds).toBe(false);
  });

  it('does not match hbuilds as part of a longer folder name', () => {
    expect(resolveStorageRoot('/srv/myhbuilds-archive/assets', '/').outsideBuilds).toBe(true);
  });
});

describe('storageRootProblem (H2)', () => {
  it('is silent outside production', () => {
    expect(storageRootProblem(resolveStorageRoot('./var/assets', BUILD), 'development')).toBeNull();
  });
  it('reports a relative root in production and cites §1.2', () => {
    expect(storageRootProblem(resolveStorageRoot('./var/assets', '/srv'), 'production')).toMatch(/relative.*§1\.2/);
  });
  it('reports an hbuilds root in production', () => {
    expect(storageRootProblem(resolveStorageRoot(`${BUILD}/x`, '/'), 'production')).toMatch(/hbuilds/);
  });
  it('is silent for a good production root', () => {
    expect(storageRootProblem(resolveStorageRoot('/home/u1/storage/assets', BUILD), 'production')).toBeNull();
  });
});
