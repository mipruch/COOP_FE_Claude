import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

const CONTAINER_CHROMIUM = '/opt/pw-browsers/chromium'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  workers: 4,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e.json' }]],
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1920, height: 1080 },
    trace: 'off',
    // ponytail: the dev container ships its own Chromium; elsewhere run `bunx playwright install chromium` once
    launchOptions: existsSync(CONTAINER_CHROMIUM) ? { executablePath: CONTAINER_CHROMIUM } : {},
  },
  webServer: { command: 'bun run build && bun run preview', url: 'http://localhost:4173', reuseExistingServer: true, timeout: 120_000 },
})
