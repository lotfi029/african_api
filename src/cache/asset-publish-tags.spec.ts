import { describe, expect, it } from 'vitest';
import { touchesAssetPublication } from './asset-publish-tags.js';

describe('touchesAssetPublication', () => {
  it('is true for publish state and any asset id field, false for text-only edits', () => {
    expect(touchesAssetPublication({ isPublished: false })).toBe(true);
    expect(touchesAssetPublication({ logoAssetId: '3' })).toBe(true);
    expect(touchesAssetPublication({ assetId: '3' })).toBe(true);
    expect(touchesAssetPublication({ coverAssetId: null })).toBe(true);
    expect(touchesAssetPublication({ nameAr: 'x', bio: 'y', sortOrder: 2 })).toBe(false);
  });
});
