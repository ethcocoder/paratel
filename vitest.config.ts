import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const src = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@paratel/core': src('./packages/core/src/index.ts'),
      '@paratel/storage-sqlite': src('./packages/storage-sqlite/src/index.ts'),
      '@paratel/adapter-grammy': src('./packages/adapter-grammy/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    pool: 'forks',
    restoreMocks: true,
  },
});
