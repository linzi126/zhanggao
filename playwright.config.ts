import { defineConfig, devices } from '@playwright/test'
const port = Number(process.env.TEST_PORT || 4173)
const basePath = process.env.BASE_PATH || '/'
const baseURL = `http://127.0.0.1:${port}${basePath}`
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined
export default defineConfig({
  testDir: 'tests/e2e', fullyParallel: false, workers: 1,
  use: { baseURL, viewport: { width: 1280, height: 900 }, acceptDownloads: true, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: `npm run build && npm run preview -- --port ${port} --strictPort`, url: baseURL, timeout: 120_000, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', channel } },
    { name: 'android-chrome', use: { ...devices['Pixel 7'], browserName: 'chromium', channel } },
    { name: 'ios-webkit', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
    ...(process.env.TEST_EDGE === '1' ? [{ name: 'desktop-edge', use: { browserName: 'chromium' as const, channel: 'msedge' as const } }] : []),
  ],
})
