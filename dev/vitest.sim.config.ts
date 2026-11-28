import { defineConfig } from 'vitest/config';

// Balance simulator: `npx vitest run --config dev/vitest.sim.config.ts` (not part of the test suite).
export default defineConfig({
  test: { include: ['dev/**/*.sim.ts'], globals: true, environment: 'node', testTimeout: 600000 },
});
