import { defineConfig, devices } from '@playwright/test'
const port = Number(process.env.TEST_PORT || 4173)
const basePath = process.env.BASE_PATH || '/'
const baseURL = `http://127.0.0.1:${port}${basePath}`
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined
const runId = process.env.GROWUP_E2E_RUN_ID ||= `${Date.now()}-${process.pid}`
export default defineConfig({
  testDir: 'tests/e2e', outputDir: `test-results/${runId}`, fullyParallel: false, workers: 1,
  use: { baseURL, viewport: { width: 1280, height: 900 }, acceptDownloads: true, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  globalSetup: './tests/e2e/global-setup.ts',
  reporter: [['list'], ['json', { outputFile: `.offline-run/e2e-results-${runId}.json` }]],
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', channel } },
    { name: 'android-chrome', use: { ...devices['Pixel 7'], browserName: 'chromium', channel } },
    { name: 'ios-webkit', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
    ...(process.env.TEST_EDGE === '1' ? [{ name: 'desktop-edge', use: { browserName: 'chromium' as const, channel: 'msedge' as const } }] : []),
  ],
})
