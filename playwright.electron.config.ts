import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: 'tests/electron', timeout: 90_000, reporter: 'list' })
