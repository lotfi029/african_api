import { describe, expect, it } from 'vitest';
import { compareMigrations, latestApplied, schemaState } from './schema-version.js';

describe('compareMigrations (H5 number rule)', () => {
  it('compares by number, not by string', () => {
    expect(compareMigrations('9_x.sql', '10_y.sql')).toBeLessThan(0);
    expect(compareMigrations('010_y.sql', '9_x.sql')).toBeGreaterThan(0);
  });
  it('breaks a tie on the full filename', () => {
    expect(compareMigrations('015_a.sql', '015_b.sql')).toBeLessThan(0);
    expect(compareMigrations('015_b.sql', '015_a.sql')).toBeGreaterThan(0);
    expect(compareMigrations('015_a.sql', '015_a.sql')).toBe(0);
  });
});

describe('latestApplied', () => {
  it('picks the highest by number, never SQL MAX', () => {
    expect(latestApplied(['001_schema.sql', '009_media_preview.sql', '10_later.sql'])).toBe('10_later.sql');
  });
  it('excludes dev fixtures this build knows of, and anything with a path', () => {
    expect(
      latestApplied(['001_schema.sql', '003_dev_sample.sql', '013_user_create.sql', '015b_dev_partner_pages.sql', 'dev/099_x.sql'], [
        '003_dev_sample.sql',
        '015b_dev_partner_pages.sql',
      ]),
    ).toBe('013_user_create.sql');
  });
  it('is null when nothing applies', () => {
    expect(latestApplied([])).toBeNull();
  });
});

describe('schemaState', () => {
  it('up / ahead / behind', () => {
    expect(schemaState('013_user_create.sql', '013_user_create.sql')).toBe('up');
    expect(schemaState('015_partner_pages.sql', '013_user_create.sql')).toBe('ahead');
    expect(schemaState('013_user_create.sql', '015_partner_pages.sql')).toBe('behind');
    expect(schemaState(null, '013_user_create.sql')).toBe('behind');
  });
  it('is null when the build does not know what it expects', () => {
    expect(schemaState('013_user_create.sql', null)).toBeNull();
  });
});
