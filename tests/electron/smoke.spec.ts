import { _electron as electron, expect, test } from '@playwright/test'
import { resolve } from 'node:path'

test('desktop shell opens the app, uploads a real file and renames a clip', async () => {
  const app = await electron.launch({ args: ['--no-sandbox', '.'] })
  const win = await app.firstWindow()
  await expect(win.getByTestId('ws-timeline')).toBeVisible()
  await expect(win.getByTestId('panel-canvas')).toBeVisible()

  // UC1: a real local file through the upload input; metadata is read from the bytes
  await win.getByTestId('asset-file-input').setInputFiles(resolve('public/demo/ocean.webm'))
  await expect.poll(() => win.evaluate(() => window.__coop.pj.doc.assets.find((a) => a.name === 'ocean.webm')?.versions[0].codec), { timeout: 20_000 }).toBe('VP9')

  // clip rename goes through the in-app dialog (Electron has no window.prompt)
  await win.evaluate(() => window.__coop.run('entity.rename', { kind: 'clip', id: 'c_logo1' }))
  await win.getByTestId('dialog-input').fill('Logo (desktop)')
  await win.getByTestId('dialog-input').press('Enter')
  await expect.poll(() => win.evaluate(() => window.__coop.pj.doc.timelines[0].clips.find((c) => c.id === 'c_logo1')?.name)).toBe('Logo (desktop)')
  await app.close()
})
