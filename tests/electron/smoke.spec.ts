import { _electron as electron, expect, test } from '@playwright/test'

test('desktop shell opens the app', async () => {
  const app = await electron.launch({ args: ['--no-sandbox', '.'] })
  const win = await app.firstWindow()
  await expect(win.getByTestId('ws-timeline')).toBeVisible()
  await expect(win.getByTestId('panel-canvas')).toBeVisible()
  await app.close()
})
