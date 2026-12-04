// UC1 · Nahrání videosouboru do systému (UF1): upload by button / file input, OS drag & drop and the
// `media.upload` command; real metadata; unplayable HAP goes through Transcode; distribution to the PCs.
import { expect, test } from '@playwright/test'
import { boot, demoFile, dropFiles, palette, poll, state, toast } from './helpers'

const newAssetId = (page: import('@playwright/test').Page, name: string) =>
  state(page, (c, n) => c.pj.doc.assets.find((a) => a.name === n)?.id ?? null, name)

test('upload button → metadata, Details, distribution badge and toolbar count', async ({ page }) => {
  await boot(page, { fast: false })
  // slow copies down so "distributing" is observable, then let them finish
  await page.evaluate(() => { window.__coop.rt.timeScale = 0.02 })
  const before = await state(page, (c) => c.rt.distributingCount)
  expect(before).toBe(1) // seed: Scene_02_Forest is still copying

  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('asset-upload').click()
  await (await chooser).setFiles(demoFile('forest.webm', 'Sunset_Promo.webm'))

  await expect(toast(page, 'Uploaded Sunset_Promo.webm')).toBeVisible()
  const id = await newAssetId(page, 'Sunset_Promo.webm')
  expect(id).toBeTruthy()
  const row = page.getByTestId(`asset-row-${id}`)
  await expect(row).toBeVisible()

  // real metadata read from the file (mediabunny), shown in the row and in Details
  const v = await state(page, (c) => c.pj.doc.assets.find((a) => a.name === 'Sunset_Promo.webm')!.versions[0])
  expect(v.codec).toBe('VP9')
  expect(v.container).toBe('WEBM')
  expect(v.width).toBeGreaterThan(0)
  expect(v.duration).toBeGreaterThan(1)
  expect(v.playable).toBe(true)
  await expect(row).toContainText(`${v.width}×${v.height}`)
  await row.click()
  const details = page.getByTestId('asset-details')
  await expect(details).toContainText('Sunset_Promo.webm')
  await expect(details).toContainText('VP9 · WEBM')
  await expect(details.getByTestId('asset-version-pill')).toHaveText(/v1 · current/)

  // distribution to every online PC starts: badge + toolbar count, then everything syncs
  await expect(page.getByTestId('dist-status')).toHaveText(`${before + 1} distributing`)
  await expect(row.getByTestId('sync-badge')).toHaveText(/%|Queued/)
  const pcs = await state(page, (c) => Object.keys(c.rt.distribution[c.pj.doc.assets.find((a) => a.name === 'Sunset_Promo.webm')!.id]))
  expect(pcs.sort()).toEqual(['pc_hd', 'pc_hd2', 'pc_imp', 'pc_srv']) // online + warning PCs; offline ones are skipped
  await page.evaluate(() => { window.__coop.rt.timeScale = 50 })
  await expect(row.getByTestId('sync-badge')).toHaveText('Synced', { timeout: 15_000 })
  await expect(page.getByTestId('dist-status')).toHaveText(/^0 distributing$/, { timeout: 15_000 })
})

test('drag files from the OS onto a folder uploads into that folder', async ({ page }) => {
  await boot(page)
  const folder = page.getByTestId('folder-f_audio')
  await dropFiles(page, folder, [demoFile('applause.webm', 'Crowd_Cheer.webm', 'audio/webm'), demoFile('logo-still.png', 'Poster.png', 'image/png')])
  await expect(toast(page, 'Uploaded 2 files')).toBeVisible()
  await poll(page, (c) => c.pj.doc.assets.filter((a) => a.name === 'Crowd_Cheer.webm' || a.name === 'Poster.png').map((a) => `${a.name}:${a.kind}:${a.folderId}`).sort())
    .toEqual(['Crowd_Cheer.webm:audio:f_audio', 'Poster.png:image:f_audio'])
  await expect(page.getByTestId('folder-f_audio')).toContainText('4 assets')

  // a file that is not media is refused with an explanation, nothing is added
  const n = await state(page, (c) => c.pj.doc.assets.length)
  await dropFiles(page, page.getByTestId('assets-pane'), [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }])
  await expect(toast(page, 'Can\'t upload “notes.txt”')).toBeVisible()
  expect(await state(page, (c) => c.pj.doc.assets.length)).toBe(n)
})

test('media.upload from the command palette and Ctrl+U', async ({ page }) => {
  await boot(page)
  let chooser = page.waitForEvent('filechooser')
  await palette(page, 'upload file')
  await (await chooser).setFiles(demoFile('logo.webm', 'Palette_Upload.webm'))
  await poll(page, (c) => c.pj.doc.assets.some((a) => a.name === 'Palette_Upload.webm')).toBe(true)

  chooser = page.waitForEvent('filechooser')
  await page.getByTestId('timeline-pane').click({ position: { x: 600, y: 10 } })
  await page.keyboard.press('Control+u')
  await (await chooser).setFiles(demoFile('led.webm', 'Shortcut_Upload.webm'))
  await poll(page, (c) => c.pj.doc.assets.some((a) => a.name === 'Shortcut_Upload.webm')).toBe(true)
  // one undo step per upload
  await page.keyboard.press('Control+z')
  await poll(page, (c) => c.pj.doc.assets.some((a) => a.name === 'Shortcut_Upload.webm')).toBe(false)
})

test('an unplayable HAP .mov is converted in Transcode, then appears and distributes', async ({ page }) => {
  await boot(page)
  // not decodable by the browser → codec guessed from the name, sent to the transcode queue
  await page.getByTestId('asset-file-input').setInputFiles({ name: 'Opening_HAP.mov', mimeType: 'video/quicktime', buffer: Buffer.alloc(64 * 1024, 7) })
  await expect(toast(page, 'Converting Opening_HAP.mov')).toBeVisible()
  const job = await state(page, (c) => c.rt.transcode.find((j) => j.fileName === 'Opening_HAP.mov'))
  expect(job?.from).toBe('HAP')
  expect(job?.to).toBe('HAP Q · 25 fps')
  expect(await newAssetId(page, 'Opening_HAP.mov')).toBeNull()
  await expect(page.getByTestId(`transcode-job-${job!.id}`)).toContainText('Opening_HAP.mov')
  await expect(page.getByTestId(`asset-job-${job!.id}`)).toBeVisible() // placeholder row in the library

  await page.evaluate(() => { window.__coop.rt.timeScale = 200 }) // run the whole queue (3 seeded jobs first)
  await poll(page, (c) => c.rt.transcode.find((j) => j.fileName === 'Opening_HAP.mov')?.state, 20_000).toBe('done')
  const id = await newAssetId(page, 'Opening_HAP.mov')
  expect(id).toBeTruthy()
  const v = await state(page, (c) => c.pj.doc.assets.find((a) => a.name === 'Opening_HAP.mov')!.versions[0])
  expect(v.codec).toBe('HAP Q')
  expect(v.playable).toBe(true)
  await expect(page.getByTestId(`transcode-job-${job!.id}`)).toContainText('Done')
  await expect(page.getByTestId(`asset-row-${id}`)).toBeVisible()
  await poll(page, (c) => Object.keys(c.rt.distribution[c.pj.doc.assets.find((a) => a.name === 'Opening_HAP.mov')!.id] ?? {}).length).toBeGreaterThan(0)
})
