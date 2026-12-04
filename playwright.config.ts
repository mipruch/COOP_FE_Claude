import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

const CONTAINER_CHROMIUM = '/opt/pw-browsers/chromium'
// E2E_PORT lets parallel checkouts run the suite without sharing (and reusing) one preview server
const PORT = Number(process.env.E2E_PORT ?? 4173)

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  workers: 4,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e.json' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1920, height: 1080 },
    trace: 'off',
    // ponytail: the dev container ships its own Chromium; elsewhere run `bunx playwright install chromium` once
    launchOptions: existsSync(CONTAINER_CHROMIUM) ? { executablePath: CONTAINER_CHROMIUM } : {},
  },
  webServer: { command: `bun run build && bunx vite preview --strictPort --port ${PORT}`, url: `http://localhost:${PORT}`, reuseExistingServer: true, timeout: 120_000 },
})
