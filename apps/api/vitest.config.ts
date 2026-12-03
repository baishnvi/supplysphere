import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'vitest/config';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        'postgresql://supplysphere:supplysphere_dev_password@localhost:5437/supplysphere_test',
      QUEUE_ENABLED: 'false',
      JWT_ACCESS_SECRET: 'test-access-secret-at-least-32-characters-long-0001',
      JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-characters-long-0002',
      INTERNAL_SERVICE_TOKEN: 'test-internal-service-token',
      SHIPPING_WEBHOOK_SECRET: 'test-webhook-secret-at-least-16-char',
      ACCESS_TOKEN_TTL_SECONDS: '900',
      REFRESH_TOKEN_TTL_DAYS: '7',
      COOKIE_SECURE: 'false',
      ANALYTICS_SERVICE_URL: 'http://localhost:8100',
      LOG_LEVEL: 'silent',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/scripts/**', 'src/server.ts', 'src/types/**'],
    },
  },
});
