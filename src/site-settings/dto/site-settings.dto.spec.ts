import { describe, expect, it } from 'vitest';
import { updateSiteSettingsSchema } from './site-settings.dto.js';

// Migration 019 / design C: the home partners section's third style.
describe('updateSiteSettingsSchema partnersHomeStyle', () => {
  it.each(['logos', 'cards', 'spotlight'])('accepts %s', (style) => {
    expect(updateSiteSettingsSchema.safeParse({ partnersHomeStyle: style }).success).toBe(true);
  });

  it('rejects anything else', () => {
    expect(updateSiteSettingsSchema.safeParse({ partnersHomeStyle: 'banner' }).success).toBe(false);
  });
});
