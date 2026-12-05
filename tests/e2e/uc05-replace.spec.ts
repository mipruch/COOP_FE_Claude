// UC5 / UF2 · Nahrazení verze obsahu: a new version with a different duration, prepared in Preview.
// "Shift following clips" ripples the layer; "Keep positions" trims in place; Take to Live publishes.
import { expect, test, type Page } from '@playwright/test'
import { boot, demoFile, poll, state, toast } from './helpers'

/** start / length of Intro and the clip after it on layer 1, in the edited (Preview) or the live document */
const layer1 = (page: Page, which: 'doc' | 'liveDoc') => state(page, (c, w) => {
  const t = c.pj[w as 'doc'].timelines[0]
  const f = (id: string) => { const k = t.clips.find((x) => x.id === id)!; return [k.start, +(k.out - k.in).toFixed(2)] }
  return { intro: f('c_intro'), forest: f('c_forest') }
}, which)

async function replaceIntroInPreview(page: Page, file: string) {
  await page.getByTestId('mode-preview').click()
  await expect(page.getByTestId('preview-banner')).toBeVisible()
  await page.getByTestId('asset-row-a_intro').click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('asset-replace').click()
  await (await chooser).setFiles(demoFile(file, 'Intro_Black_Hall_v4.webm'))
}

test('shorter version, "Shift following clips", then Take to Live', async ({ page }) => {
  await boot(page)
  await replaceIntroInPreview(page, 'logo.webm') // 20 s instead of 42 s
  const dlg = page.getByTestId('replace-version')
  await expect(dlg).toContainText(/The new version is shorter \(−00:00:22:\d\d\)/)
  await expect(dlg).toContainText('Main Show · Intro – Main (at 00:00:00:00)')
  await expect(dlg).toContainText('Rehearsal · Intro_Black_Hall.mov (at 00:00:20:00)')
  await expect(dlg).toContainText('Lobby Loop · playlist item (follows the new length)')
  await dlg.getByTestId('dialog-shift').click()

  await expect(toast(page, 'Intro_Black_Hall.mov is now v4')).toContainText('Prepared in Preview')
  await expect(page.getByTestId('asset-version-pill')).toHaveText('v4 · current')
  expect(await layer1(page, 'doc')).toEqual({ intro: [0, 20], forest: [20, 71] }) // the next clip moved up by 22 s
  expect(await layer1(page, 'liveDoc')).toEqual({ intro: [0, 42], forest: [42, 71] }) // outputs unchanged so far
  await expect(page.getByTestId('pending-count')).not.toHaveText('0 pending changes')
  await poll(page, (c) => c.pj.liveDoc.assets.find((a) => a.id === 'a_intro')!.currentVersion).toBe(3)

  await page.getByTestId('take-live').click()
  await poll(page, (c) => c.pj.pending.length).toBe(0)
  expect(await layer1(page, 'liveDoc')).toEqual({ intro: [0, 20], forest: [20, 71] })
  await poll(page, (c) => c.pj.liveDoc.assets.find((a) => a.id === 'a_intro')!.currentVersion).toBe(4)
})

test('shorter version, "Keep positions": the clip is trimmed, nothing else moves', async ({ page }) => {
  await boot(page)
  await replaceIntroInPreview(page, 'logo.webm')
  await page.getByTestId('replace-version').getByTestId('dialog-keep').click()
  await expect(toast(page, 'Intro_Black_Hall.mov is now v4')).toBeVisible()
  expect(await layer1(page, 'doc')).toEqual({ intro: [0, 20], forest: [42, 71] }) // a 22 s gap is left
  expect(await layer1(page, 'liveDoc')).toEqual({ intro: [0, 42], forest: [42, 71] })
  await page.keyboard.press('Control+Shift+Enter') // Take to Live from the keyboard
  await poll(page, (c) => c.pj.pending.length).toBe(0)
  expect(await layer1(page, 'liveDoc')).toEqual({ intro: [0, 20], forest: [42, 71] })
})

test('longer version: Shift makes room, Keep cannot grow into the next clip; Cancel changes nothing', async ({ page }) => {
  await boot(page)
  await replaceIntroInPreview(page, 'ocean.webm') // 64 s
  const dlg = page.getByTestId('replace-version')
  await expect(dlg).toContainText(/The new version is longer \(\+00:00:22:\d\d\)/)
  await dlg.getByTestId('dialog-cancel').click()
  await expect(toast(page, 'Version not replaced')).toBeVisible()
  await poll(page, (c) => c.pj.doc.assets.find((a) => a.id === 'a_intro')!.versions.length).toBe(3)

  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('asset-replace').click()
  await (await chooser).setFiles(demoFile('ocean.webm', 'Intro_Black_Hall_v4.webm'))
  await dlg.getByTestId('dialog-keep').click()
  await poll(page, (c) => c.pj.doc.assets.find((a) => a.id === 'a_intro')!.currentVersion).toBe(4)
  expect(await layer1(page, 'doc')).toEqual({ intro: [0, 42], forest: [42, 71] }) // no room to extend

  // switch back to v3 from the version dropdown, then to v4 again with Shift
  await page.getByTestId('asset-version-select').click()
  await page.getByRole('option', { name: /^v3/ }).click()
  await dlg.getByTestId('dialog-shift').click() // 64 → 42 s is "shorter" again
  await poll(page, (c) => c.pj.doc.assets.find((a) => a.id === 'a_intro')!.currentVersion).toBe(3)
  await page.getByTestId('asset-latest').click()
  await expect(dlg).toContainText(/longer \(\+00:00:22:\d\d\)/)
  await dlg.getByTestId('dialog-shift').click()
  await poll(page, (c) => c.pj.doc.assets.find((a) => a.id === 'a_intro')!.currentVersion).toBe(4)
  expect(await layer1(page, 'doc')).toEqual({ intro: [0, 64], forest: [64, 71] })

  // Discard drops every pending change: the edited document is the live one again
  await page.getByTestId('discard').click()
  await poll(page, (c) => c.pj.pending.length).toBe(0)
  expect(await layer1(page, 'doc')).toEqual({ intro: [0, 42], forest: [42, 71] })
  await poll(page, (c) => c.pj.doc.assets.find((a) => a.id === 'a_intro')!.versions.length).toBe(3)
})
