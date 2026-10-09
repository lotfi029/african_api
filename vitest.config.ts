import { defineConfig } from 'vitest/config';

// AFRICA-FIX 2.0: unit tests for pure helpers. `*.spec.ts` under src/ is
// excluded from `nest build` (tsconfig.build.json), so specs never ship.
// End-to-end behaviour stays in scripts/smoke.mjs against a live API + DB.
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
  },
});
