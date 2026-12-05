// Feedback round 1 (media & timeline): frame timecodes, playlists only in the Timelines browser, pane footers
// with the create / delete buttons, Shift-click ranges, Ctrl+A, drop an asset on a clip to replace it, and
// the layer drag payload that regions accept.
import { expect, test, type Page } from '@playwright/test'
import { boot, choose, demoFile, dropFiles, poll, showTab, state, switchWorkspace, toast } from './helpers'

const TC = /^\d\d:\d\d:\d\d:\d\d$/
const clipOf = (page: Page, id: string) => state(page, (c, i) => c.pj.doc.timelines[0].clips.find((x) => x.id === i)!, id)
const sel = (page: Page) => poll(page, (c) => c.rt.selection.map((s) => s.id))
async function pause(page: Page) {
  await page.getByTestId('timeline-play').click()
  await poll(page, (c) => c.rt.play['timeline:tl_main'].playing).toBe(false)
}
const setTime = (page: Page, t: number) => page.evaluate((x) => { window.__coop.rt.play['timeline:tl_main'].time = x }, t)

test('1 · timecodes are HH:MM:SS:FF at the timeline fps; time fields take timecode; ruler shows frames when zoomed in', async ({ page }) => {
  await boot(page, { fast: false })
  await pause(page)
  await setTime(page, 61.48) // .48 s = frame 12 at 25 fps
  await expect(page.getByTestId('timeline-timecode')).toHaveText('00:01:01:12')
  await expect(page.getByTestId('timeline-playhead-label')).toHaveText('00:01:01:12')

  // clip details: In / Out / Start / Duration are timecode fields
  await page.getByTestId('clip-c_logo1').click()
  const start = page.getByTestId('clip-start')
  await expect(start).toHaveValue('00:00:28:00')
  await expect(page.getByTestId('clip-duration')).toHaveValue('00:00:20:00')
  await start.fill('00:00:30:05')
  await start.press('Enter')
  await poll(page, (c) => c.pj.doc.timelines[0].clips.find((x) => x.id === 'c_logo1')!.start).toBeCloseTo(30.2)
  await start.fill('+5') // nudge by frames
  await start.press('Enter')
  await poll(page, (c) => c.pj.doc.timelines[0].clips.find((x) => x.id === 'c_logo1')!.start).toBeCloseTo(30.4)
  await expect(page.getByTestId('details-clip')).toContainText('00:00:30:10 → 00:00:50:10')

  // timeline details: frame rate select; every timecode follows it
  await page.evaluate(() => (window.__coop.rt.select as (r: unknown) => void)({ kind: 'timeline', id: 'tl_main' }))
  await expect(page.getByTestId('timeline-duration')).toHaveValue('00:05:00:00')
  await choose(page, 'timeline-fps', '30 fps')
  await poll(page, (c) => c.pj.doc.timelines[0].fps).toBe(30)
  await expect(page.getByTestId('timeline-timecode')).toHaveText('00:01:01:14') // .48 s = frame 14 at 30 fps

  // ← → step one frame of the timeline's fps
  await setTime(page, 10)
  await page.getByTestId('timeline-breadcrumb').click()
  await page.keyboard.press('ArrowRight')
  await poll(page, (c) => Math.round(c.rt.play['timeline:tl_main'].time * 30)).toBe(301)

  // ruler: MM:SS at coarse zoom, frame timecode zoomed in close
  const tick = page.getByTestId('ruler-tick').nth(1)
  await expect(tick).toHaveText(/^\d\d:\d\d$/)
  const tracks = page.locator('[data-clip]').first().locator('xpath=..')
  const b = (await tracks.boundingBox())!
  await page.mouse.move(b.x + 200, b.y + 20)
  await page.keyboard.down('Control')
  for (let i = 0; i < 45; i++) await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  await expect(tick).toHaveText(TC)
  await expect(tick).toHaveText('00:00:00:03') // 3 frames apart at 30 fps
})

test('2 + 3 · playlists only in the Timelines browser; create / delete buttons and stats in the pane footers', async ({ page }) => {
  await boot(page, { fast: false })
  const assets = page.getByTestId('assets-pane')
  await expect(assets.getByRole('button', { name: 'Playlists', exact: true })).toHaveCount(0)
  await expect(assets.locator('[data-testid^="playlist-row-"]')).toHaveCount(0)
  await expect(assets).toContainText(/\d+ assets$/)
  await expect(assets).not.toContainText('playlists')
  // footer, below the list: Upload, New folder, Delete
  const search = (await page.getByTestId('asset-search').boundingBox())!
  for (const id of ['asset-upload', 'assets-new-folder', 'assets-delete']) expect((await page.getByTestId(id).boundingBox())!.y).toBeGreaterThan(search.y + 200)
  await expect(page.getByTestId('asset-upload')).toHaveAttribute('title', /Upload.*\(Ctrl\+U\)/)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('assets-delete')).toBeDisabled()
  await page.getByTestId('asset-row-a_led').click()
  await page.getByTestId('assets-delete').click()
  await expect(toast(page, 'Deleted LED_Pattern_A.mp4')).toBeVisible()
  await poll(page, (c) => c.pj.doc.assets.some((a) => a.id === 'a_led')).toBe(false)
  await page.getByTestId('assets-new-folder').click()
  await poll(page, (c) => c.pj.doc.folders.filter((f) => f.scope === 'assets').length).toBe(4)

  await showTab(page, 'timelines')
  const tls = page.getByTestId('timelines-pane')
  await expect(tls).toContainText('2 timelines · 2 playlists')
  await expect(tls.getByTestId('playlist-row-pl_preshow')).toBeVisible()
  await tls.getByTestId('playlist-row-pl_preshow').click()
  await page.getByTestId('timelines-delete').click()
  await poll(page, (c) => c.pj.doc.playlists.map((p) => p.id)).toEqual(['pl_lobby'])
  await expect(tls).toContainText('2 timelines · 1 playlist')
  await page.getByTestId('timelines-new-playlist').click()
  await poll(page, (c) => c.pj.doc.playlists.length).toBe(2)
})

test('4 + 5 · Shift-click selects a range, Ctrl toggles, Ctrl+A selects all (assets, timelines, playlist)', async ({ page }) => {
  await boot(page, { fast: false })
  // Asset Browser
  await page.getByTestId('asset-row-a_intro').click()
  await page.getByTestId('asset-row-a_finale').click({ modifiers: ['Shift'] })
  await sel(page).toEqual(['a_intro', 'a_forest', 'a_particles', 'a_finale'])
  await page.getByTestId('asset-row-a_forest').click({ modifiers: ['Control'] })
  await sel(page).toEqual(['a_intro', 'a_particles', 'a_finale'])
  await page.keyboard.press('Control+a')
  const visible = await page.getByTestId('assets-pane').locator('[data-testid^="asset-row-"]').count()
  await poll(page, (c) => c.rt.selection.filter((s) => s.kind === 'asset').length).toBe(visible)

  // Timelines & Playlists, in display order
  await showTab(page, 'timelines')
  await page.getByTestId('timeline-row-tl_main').click()
  await page.getByTestId('playlist-row-pl_lobby').click({ modifiers: ['Shift'] })
  await sel(page).toEqual(['tl_main', 'tl_rehearsal', 'pl_lobby'])
  await page.keyboard.press('Control+a')
  await poll(page, (c) => c.rt.selection.map((s) => `${s.kind}:${s.id}`).sort()).toEqual(['playlist:pl_lobby', 'playlist:pl_preshow', 'timeline:tl_main', 'timeline:tl_rehearsal'])

  // Playlist items
  await switchWorkspace(page, 'playlist')
  await page.evaluate(() => { window.__coop.rt.openPlaylist = 'pl_lobby' })
  await page.getByTestId('playlist-item-pi1').click()
  await page.getByTestId('playlist-item-pi3').click({ modifiers: ['Shift'] })
  await sel(page).toEqual(['pi1', 'pi2', 'pi3'])
  await page.keyboard.press('Control+a')
  await sel(page).toEqual(['pi1', 'pi2', 'pi3', 'pi4', 'pi5'])
})

test('6 · drop an asset on a clip replaces its source (Undo, Shift = insert, cycles refused, OS files too)', async ({ page }) => {
  await boot(page, { fast: false })
  await pause(page)
  const before = await clipOf(page, 'c_intro')
  const count = (await state(page, (c) => c.pj.doc.timelines[0].clips.length))

  // the clip under the cursor is highlighted as the replace target while dragging
  await page.getByTestId('asset-row-a_logo').hover()
  await page.mouse.down()
  const target = page.getByTestId('clip-c_intro')
  await target.hover({ position: { x: 60, y: 20 } })
  await target.hover({ position: { x: 80, y: 24 } })
  await expect(page.getByTestId('clip-replace-hint')).toContainText('Replace with Logo_Reveal.mov')
  await page.mouse.up()
  await expect(toast(page, 'Replaced Intro – Main with Logo_Reveal.mov')).toBeVisible()
  const after = await clipOf(page, 'c_intro')
  expect(after.source).toEqual({ kind: 'asset', id: 'a_logo' })
  expect([after.name, after.start, after.layerId, after.in, after.out]).toEqual(['Logo_Reveal.mov', before.start, before.layerId, 0, 20]) // logo is 20 s < 42 s
  expect(await state(page, (c) => c.pj.doc.timelines[0].clips.length)).toBe(count)
  await expect(page.getByTestId('clip-replace-hint')).toHaveCount(0)

  await toast(page, 'Replaced Intro – Main').getByRole('button', { name: 'Undo' }).click()
  await poll(page, (c) => c.pj.doc.timelines[0].clips.find((x) => x.id === 'c_intro')!.source.id).toBe('a_intro')

  // Shift+drop keeps the old behaviour: a new clip is inserted, the clip under it keeps its source
  // (Playwright's mouse drag drops modifier keys, so the drop is dispatched with a DataTransfer)
  const dt = await page.evaluateHandle(() => new DataTransfer())
  await page.getByTestId('asset-row-a_logo').dispatchEvent('dragstart', { dataTransfer: dt })
  const fb = (await page.getByTestId('clip-c_forest').boundingBox())!
  const at = { dataTransfer: dt, shiftKey: true, clientX: fb.x + 40, clientY: fb.y + 20 }
  await page.getByTestId('clip-c_forest').dispatchEvent('dragover', at)
  await expect(page.getByTestId('clip-replace-hint')).toHaveCount(0)
  await page.getByTestId('clip-c_forest').dispatchEvent('drop', at)
  await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBeGreaterThan(count)
  expect((await clipOf(page, 'c_forest')).source.id).toBe('a_forest')

  // a timeline can't go inside itself
  await showTab(page, 'timelines')
  await page.getByTestId('timeline-row-tl_main').dragTo(page.getByTestId('clip-c_intro'), { targetPosition: { x: 60, y: 20 } })
  await expect(toast(page, "Can't put Main Show inside Main Show")).toBeVisible()
  expect((await clipOf(page, 'c_intro')).source.id).toBe('a_intro')

  // OS files dropped on a clip: upload, then replace
  await dropFiles(page, page.getByTestId('clip-c_logo1'), [demoFile('led.webm', 'New_Logo.webm')])
  await poll(page, (c) => c.pj.doc.timelines[0].clips.find((x) => x.id === 'c_logo1')!.name, 20_000).toBe('New_Logo.webm')
  await poll(page, (c) => c.pj.doc.assets.find((a) => a.name === 'New_Logo.webm')?.id === c.pj.doc.timelines[0].clips.find((x) => x.id === 'c_logo1')!.source.id).toBe(true)
})

test('7 · a layer drags as { kind: layer, parentId: timeline } and still reorders', async ({ page }) => {
  await boot(page, { fast: false })
  const grip = page.getByTestId('layer-l2').locator('[draggable="true"]')
  const dt = await page.evaluateHandle(() => new DataTransfer())
  await grip.dispatchEvent('dragstart', { dataTransfer: dt })
  expect(JSON.parse(await dt.evaluate((d) => d.getData('application/x-coop')))).toEqual({ type: 'entities', refs: [{ kind: 'layer', id: 'l2', parentId: 'tl_main' }] })
  await page.evaluate(() => window.dispatchEvent(new Event('dragend')))

  await grip.dragTo(page.getByTestId('layer-l4'), { targetPosition: { x: 60, y: 60 } })
  await poll(page, (c) => c.pj.doc.timelines[0].layers.map((l) => l.id)).toEqual(['l1', 'l3', 'l4', 'l2'])
})
