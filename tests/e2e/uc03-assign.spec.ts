// UC3 · Přiřazení obsahu k výstupu: a playlist's target region, a timeline layer's target, "Send to
// region" (context menu + palette), and the pre-flight warnings (UF3) before something goes live.
import { expect, test } from '@playwright/test'
import { boot, choose, contextMenu, poll, state, toast } from './helpers'

test('playlist → target region: plays LIVE there, undo restores', async ({ page }) => {
  await boot(page)
  await page.getByTestId('playlist-row-pl_preshow').dblclick()
  await expect(page.getByTestId('ws-playlist')).toHaveAttribute('aria-current', 'true')
  const pane = page.getByTestId('playlist-pane')
  await expect(pane).toContainText('Pre-show')
  await expect(pane).toContainText('Choose a target to show this playlist on a screen.')
  await expect(page.getByTestId('playlist-target')).toHaveText(/Not playing anywhere/)

  await choose(page, 'playlist-target', 'Stěna (3 regions)')
  await expect(toast(page, 'Pre-show now plays on Stěna')).toBeVisible()
  await poll(page, (c) => c.pj.doc.groups[0].feed).toEqual({ kind: 'playlist', id: 'pl_preshow' })
  await expect(page.getByTestId('playlist-plays-on')).toContainText('Stěna · LIVE')
  // the layers of Main Show that used Stěna were replaced: one region shows one source
  await poll(page, (c) => c.pj.doc.timelines[0].layers.filter((l) => l.target?.id === 'g_stena').length).toBe(0)
  await poll(page, (c) => ['r_left', 'r_center', 'r_right'].map((r) => c.signal().regions[r].feeds.map((f) => f.source.id).join())).toEqual(['pl_preshow', 'pl_preshow', 'pl_preshow'])
  await expect(page.getByTestId('playlist-preflight')).toHaveCount(0) // both PCs online, every file copied

  // re-target: only one place at a time
  await choose(page, 'playlist-target', /^Region 1$/)
  await poll(page, (c) => [c.pj.doc.groups[0].feed, c.pj.doc.regions.find((r) => r.id === 'r_1')!.feed]).toEqual([null, { kind: 'playlist', id: 'pl_preshow' }])
  await expect(page.getByTestId('playlist-plays-on')).toContainText('Region 1 · LIVE')

  await choose(page, 'playlist-target', 'Not playing anywhere')
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_1')!.feed).toBeNull()
  await expect(pane).toContainText('Choose a target to show this playlist on a screen.')
})

test('pre-flight warns about an offline PC and files still copying', async ({ page }) => {
  await boot(page, { fast: false })
  await page.evaluate(() => { window.__coop.rt.timeScale = 0.01 }) // keep Scene_02_Forest copying to COOP HD 2
  await page.getByTestId('playlist-row-pl_preshow').dblclick()
  await choose(page, 'playlist-target', /^TV$/)
  // TV is mapped to LED-CTRL, which is offline
  await expect(toast(page, 'Pre-show now plays on TV')).toContainText('Replaced: Lobby Loop')
  const warn = page.getByTestId('playlist-preflight')
  await expect(warn).toHaveCount(1)
  await expect(warn).toContainText('LED-CTRL is offline – TV won’t show this playlist.')
  await expect(page.getByTestId('playlist-plays-on')).toContainText('TV')
  await expect(page.getByTestId('playlist-plays-on')).not.toContainText('LIVE')
  expect(await state(page, (c) => c.signal().regions.r_tv.live)).toBe(false)
  await warn.getByRole('button', { name: 'Show PC' }).click()
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'pc', id: 'pc_led' })

  // Lobby Loop contains Scene_02_Forest, which is still being copied to COOP HD 2 (Region 1)
  await page.evaluate(() => { window.__coop.rt.openPlaylist = 'pl_lobby' })
  await expect(page.getByTestId('playlist-pane')).toContainText('Lobby Loop')
  await choose(page, 'playlist-target', /^Region 1$/)
  await expect(page.getByTestId('playlist-preflight')).toContainText('Still copying 1 file to COOP HD 2.')
})

test('timeline layer → target region replaces the direct feed (with undo)', async ({ page }) => {
  await boot(page)
  await expect(page.getByTestId('layer-target-l3')).toHaveText(/Region 1/)
  await choose(page, 'layer-target-l3', /^TV$/)
  await expect(toast(page, 'TV was fed by Lobby Loop — replaced')).toBeVisible()
  await poll(page, (c) => [c.pj.doc.timelines[0].layers[2].target, c.pj.doc.regions.find((r) => r.id === 'r_tv')!.feed])
    .toEqual([{ kind: 'region', id: 'r_tv' }, null])
  await poll(page, (c) => c.signal().regions.r_tv.feeds.map((f) => f.via)).toEqual(['layer'])

  // the same routing is available in Details (layer selected) and is one undo step
  await page.getByTestId('layer-l4').click({ position: { x: 40, y: 18 } }) // the name row (the lower row holds the controls)
  await expect(page.getByTestId('details-layer')).toBeVisible()
  await choose(page, 'details-layer-target', 'Stěna')
  await poll(page, (c) => c.pj.doc.timelines[0].layers[3].target).toEqual({ kind: 'group', id: 'g_stena' })
  await expect(page.getByTestId('layer-target-l4')).toHaveText(/Stěna/)

  await page.getByTestId('timeline-pane').click({ position: { x: 600, y: 10 } })
  await page.keyboard.press('Control+z')
  await poll(page, (c) => c.pj.doc.timelines[0].layers[3].target).toEqual({ kind: 'region', id: 'r_1' })
  await page.keyboard.press('Control+z')
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_tv')!.feed).toEqual({ kind: 'playlist', id: 'pl_lobby' })
})

test('"Send to region" from the context menu and from the palette', async ({ page }) => {
  await boot(page)
  await contextMenu(page, page.getByTestId('asset-row-a_finale'), 'Send to region', /^Region 1/)
  const t = toast(page, 'Finale_Loop.mov now plays on Region 1')
  await expect(t).toContainText('Replaced: Main Show · Region 1, Main Show · Region 1 Underlay')
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_1')!.feed).toEqual({ kind: 'asset', id: 'a_finale' })
  await poll(page, (c) => c.signal().regions.r_1.live).toBe(true)
  await t.getByRole('button', { name: 'Undo' }).click()
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_1')!.feed).toBeNull()
  await poll(page, (c) => c.pj.doc.timelines[0].layers[2].target).toEqual({ kind: 'region', id: 'r_1' })

  // palette: the selected asset is the target, then pick the region in a second step
  await page.getByTestId('asset-row-a_logo').click()
  await page.keyboard.press('Control+k')
  await page.getByTestId('palette-input').fill('send to region')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette-step')).toContainText('Send to region')
  await page.getByTestId('palette-input').fill('stěna')
  await page.keyboard.press('Enter')
  await expect(toast(page, 'Logo_Reveal.mov now plays on Stěna')).toBeVisible()
  await poll(page, (c) => c.pj.doc.groups[0].feed).toEqual({ kind: 'asset', id: 'a_logo' })
})

// Canvas module is not merged yet (CanvasPane is a placeholder) – re-enable with the canvas spec.
test.skip('drop an asset onto a region in the Canvas (needs the canvas module)', async () => {})
