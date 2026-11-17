import { describe, expect, it } from 'vitest';
import { inDurationBuckets, likePattern, readDurations, readSort } from './library-query.js';
import { sourceChanged } from './library-items.controller.js';

describe('readSort', () => {
  it('accepts the three sorts and falls back otherwise', () => {
    expect(readSort({ sort: 'newest' }, 'editor')).toBe('newest');
    expect(readSort({ sort: 'title' }, 'editor')).toBe('title');
    expect(readSort({ sort: 'bogus' }, 'newest')).toBe('newest');
    expect(readSort({}, 'editor')).toBe('editor');
    expect(readSort({ sort: ['newest', 'title'] }, 'editor')).toBe('editor');
  });
});

describe('readDurations', () => {
  it('reads known buckets and drops unknown ones', () => {
    expect(readDurations({ dur: 'short,long,huge' })).toEqual(['short', 'long']);
  });
  it('treats all three buckets as no filter', () => {
    expect(readDurations({ dur: 'short,medium,long' })).toEqual([]);
  });
  it('is empty without the parameter', () => {
    expect(readDurations({})).toEqual([]);
  });
});

describe('inDurationBuckets', () => {
  it('splits at 15 and 45 minutes', () => {
    expect(inDurationBuckets(14 * 60, ['short'])).toBe(true);
    expect(inDurationBuckets(15 * 60, ['medium'])).toBe(true);
    expect(inDurationBuckets(45 * 60, ['medium'])).toBe(true);
    expect(inDurationBuckets(46 * 60, ['long'])).toBe(true);
    expect(inDurationBuckets(46 * 60, ['short', 'medium'])).toBe(false);
  });
  it('excludes an unknown duration once filtering', () => {
    expect(inDurationBuckets(null, ['short'])).toBe(false);
    expect(inDurationBuckets(null, [])).toBe(true);
  });
});

describe('likePattern', () => {
  it('escapes the user’s own wildcards', () => {
    expect(likePattern('50%_off')).toBe('%50\\%\\_off%');
  });
});

describe('sourceChanged', () => {
  it('is false for the same link re-sent by the form (the cover-overwrite bug)', () => {
    expect(sourceChanged('https://youtu.be/x', { sourceUrl: 'https://youtu.be/x' })).toBe(false);
    expect(sourceChanged(' https://youtu.be/x ', { sourceUrl: 'https://youtu.be/x' })).toBe(false);
  });
  it('is true for a new link or a cleared one', () => {
    expect(sourceChanged('https://youtu.be/y', { sourceUrl: 'https://youtu.be/x' })).toBe(true);
    expect(sourceChanged('', { sourceUrl: 'https://youtu.be/x' })).toBe(true);
    expect(sourceChanged(null, { sourceUrl: null })).toBe(false);
  });
});
