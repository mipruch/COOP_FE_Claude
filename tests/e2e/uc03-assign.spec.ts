// UC3 · Přiřazení obsahu k výstupu: a playlist's target region, a timeline layer's target, "Send to
// region" (context menu + palette), and the pre-flight warnings (UF3) before something goes live.
import { expect, test } from '@playwright/test'
import { boot, canvasPoint, choose, contextMenu, dragToCanvas, poll, showTab, state, toast } from './helpers'

test('playlist → target region: plays LIVE there, undo restores', async ({ page }) => {
  await boot(page)
  await showTab(page, 'timelines')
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
  await poll(page, (c) => ['r_left', 'r_center', 'r_right'].map((r) => c.signal().regions[r].feeds.map((f) => (f.via === 'feed' ? f.source.id : f.timelineId)).join())).toEqual(['pl_preshow', 'pl_preshow', 'pl_preshow'])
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
  await showTab(page, 'timelines')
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

test('Canvas: drop an asset on a region → "Play directly" or "Add to timeline layer"', async ({ page }) => {
  await boot(page)
  const pop = page.getByTestId('canvas-drop-popover')

  // Play directly on Region 1 (replaces the Main Show layers routed there)
  await dragToCanvas(page, page.getByTestId('asset-row-a_finale'), await canvasPoint(page, { kind: 'region', id: 'r_1' }))
  await expect(pop).toContainText('Assign Finale_Loop.mov')
  await pop.getByTestId('canvas-drop-feed').click()
  await expect(toast(page, 'Finale_Loop.mov now plays on Region 1')).toBeVisible()
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_1')!.feed).toEqual({ kind: 'asset', id: 'a_finale' })
  await poll(page, (c) => c.signal().regions.r_1.feeds.map((f) => f.via)).toEqual(['feed'])

  // a group member: the popover offers group vs. member; default is the group. Add to the layer that targets it
  const clips = await state(page, (c) => c.pj.doc.timelines[0].clips.length)
  const at = await state(page, (c) => c.rt.play['timeline:tl_main'].time)
  await dragToCanvas(page, page.getByTestId('asset-row-a_logo'), await canvasPoint(page, { kind: 'region', id: 'r_center' }))
  await expect(pop).toContainText('Stěna (group)')
  await expect(pop.getByTestId('canvas-drop-layer')).toContainText('Add to timeline layer targeting this group')
  await pop.getByTestId('canvas-drop-layer').click()
  await expect(toast(page, /Logo_Reveal\.mov added to Main Show at/)).toBeVisible()
  await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBe(clips + 1)
  const added = await state(page, (c) => { const k = c.pj.doc.timelines[0].clips.at(-1)!; return { layer: k.layerId, src: k.source.id, start: k.start } })
  expect(added.src).toBe('a_logo')
  expect(['l1', 'l2']).toContain(added.layer) // reuses a layer already routed to Stěna
  expect(added.start).toBeGreaterThanOrEqual(Math.floor(at))
  await poll(page, (c) => c.rt.primary?.kind).toBe('clip')

  // a region nobody routes a layer to: "Add to timeline layer" creates one targeting it
  await dragToCanvas(page, page.getByTestId('asset-row-a_led'), await canvasPoint(page, { kind: 'region', id: 'r_tv' }))
  await pop.getByTestId('canvas-drop-layer').click()
  await expect(toast(page, /LED_Pattern_A\.mp4 added to Main Show/)).toContainText('New layer “TV” targets TV.')
  await poll(page, (c) => [c.pj.doc.timelines[0].layers[0].name, c.pj.doc.timelines[0].layers[0].target]).toEqual(['TV', { kind: 'region', id: 'r_tv' }]) // new layer on top
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_tv')!.feed).toBeNull() // the direct Lobby Loop feed was replaced

  // dropping on empty canvas assigns nothing
  const pane = (await page.getByTestId('canvas-pane').boundingBox())!
  await dragToCanvas(page, page.getByTestId('asset-row-a_logo'), { x: pane.x + 40, y: pane.y + pane.height - 60 })
  await expect(toast(page, 'Drop onto a region to assign content')).toBeVisible()
  await expect(pop).toHaveCount(0)
})
