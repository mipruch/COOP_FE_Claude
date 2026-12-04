import { expect, test } from '@playwright/test'

test('workspaces switch with buttons and Alt+1..4', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('panel-canvas')).toBeVisible()
  await page.getByTestId('ws-mapping').click()
  await expect(page.getByTestId('panel-regionSelection')).toBeVisible()
  await page.keyboard.press('Alt+4')
  await expect(page.getByTestId('panel-regions')).toBeVisible()
  await page.keyboard.press('Alt+3')
  await expect(page.getByTestId('panel-playlist')).toBeVisible()
  await page.keyboard.press('Alt+1')
  await expect(page.getByTestId('panel-timeline')).toBeVisible()
})
