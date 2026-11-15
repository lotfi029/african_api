import { describe, expect, it } from 'vitest';
import { featuredFirst } from './home.service.js';

const row = (id: string) => ({ id });

describe('featuredFirst (migration 023)', () => {
  it('returns the newest rows unchanged when nothing is featured', () => {
    expect(featuredFirst(null, [row('3'), row('2'), row('1')], 3).map((r) => r.id)).toEqual(['3', '2', '1']);
  });

  it('puts an older featured row first and drops the last one to keep the limit', () => {
    expect(featuredFirst(row('9'), [row('3'), row('2'), row('1')], 3).map((r) => r.id)).toEqual(['9', '3', '2']);
  });

  it('does not repeat a featured row that is already among the newest', () => {
    expect(featuredFirst(row('2'), [row('3'), row('2'), row('1')], 3).map((r) => r.id)).toEqual(['2', '3', '1']);
  });
});
