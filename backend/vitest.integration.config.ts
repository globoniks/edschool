import { defineConfig } from 'vitest/config';

// Runs the real server against a real database: TEST_DATABASE_URL=... npm run test:integration
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.itest.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
