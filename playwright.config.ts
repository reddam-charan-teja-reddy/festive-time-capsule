import { defineConfig, devices } from '@playwright/test';

const useExternalUrl = Boolean(process.env.E2E_BASE_URL);

export default defineConfig({
  testDir: './apps/web/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 150_000,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  ...(useExternalUrl
    ? {}
    : {
        webServer: [
          {
            command:
              'npm run build:shared && npm run build:api && tsx scripts/bootstrap-local.ts --reset-rl && npm run seed:local && node apps/api/dist/main.js',
            url: 'http://localhost:3000/api/health',
            timeout: 90_000,
            reuseExistingServer: !process.env.CI,
            env: {
              ...process.env,
              PORT: '3000',
              NODE_ENV: 'development',
              ENABLE_LOCAL_SCHEDULER: 'true',
              AWS_REGION: 'ap-southeast-2',
              DYNAMODB_ENDPOINT: 'http://localhost:8000',
              S3_ENDPOINT: 'http://localhost:4566',
              TABLE_NAME: 'FestiveCapsulesTable',
              MEDIA_BUCKET: 'festive-capsule-media-local',
              APP_ORIGIN: 'http://localhost:5173',
              SESSION_SIGNING_SECRET: 'e2e-session-secret-0123456789abcdef',
              IP_PEPPER: 'e2e-pepper-0123456789abcdef',
              AWS_ACCESS_KEY_ID: 'test',
              AWS_SECRET_ACCESS_KEY: 'test',
            },
          },
          {
            command: 'npm --workspace=@festive/web run dev -- --port 5173',
            url: 'http://localhost:5173',
            timeout: 45_000,
            reuseExistingServer: !process.env.CI,
          },
        ],
      }),
  projects: [
    {
      name: 'chromium',
      testMatch: /festive-capsule\.e2e\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chrome',
      testMatch: /mobile-sample\.e2e\.spec\.ts/,
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
  ],
});
