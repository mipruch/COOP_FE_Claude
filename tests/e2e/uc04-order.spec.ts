// UC4 · Úprava pořadí a časování: playlist reorder / add / remove, timeline add / move / trim / split /
// delete – all by mouse and keyboard, each one undo step.
import { expect, test, type Page } from '@playwright/test'
import { boot, poll, state, switchWorkspace, toast } from './helpers'

const items = (page: Page, pl: string) => state(page, (c, id) => c.pj.doc.playlists.find((p) => p.id === id)!.items.map((i) => i.id), pl)

test('playlist: drag to reorder, add from the + menu, remove with Delete, undo', async ({ page }) => {
  await boot(page, { fast: false }) // real-time queue: a finishing seeded transcode would add its own undo step (known issue)
  await switchWorkspace(page, 'playlist')
  await page.evaluate(() => { window.__coop.rt.openPlaylist = 'pl_lobby' })
  const pane = page.getByTestId('playlist-pane')
  await expect(pane).toContainText('5 items')
  expect(await items(page, 'pl_lobby')).toEqual(['pi1', 'pi2', 'pi3', 'pi4', 'pi5'])

  // drag the last item onto the top half of the first one → it becomes first
  await page.getByTestId('playlist-item-pi5').dragTo(page.getByTestId('playlist-item-pi1'), { targetPosition: { x: 40, y: 4 } })
  await poll(page, (c) => c.pj.doc.playlists[0].items.map((i) => i.id)).toEqual(['pi5', 'pi1', 'pi2', 'pi3', 'pi4'])
  await expect(pane.locator('[data-testid^="playlist-item-"]').first()).toHaveAttribute('data-testid', 'playlist-item-pi5')

  // add from the footer menu → appended and selected
  await page.getByTestId('playlist-add').click()
  await page.getByRole('menuitem', { name: 'Applause.wav' }).click()
  await poll(page, (c) => c.pj.doc.playlists[0].items.length).toBe(6)
  const added = (await items(page, 'pl_lobby'))[5]
  await expect(pane).toContainText('6 items')
  await poll(page, (c) => c.rt.selection.map((s) => s.id)).toEqual([added])

  // remove with the keyboard (Delete) → toast with Undo
  await page.getByTestId('playlist-item-pi3').click()
  await page.keyboard.press('Delete')
  await expect(toast(page, 'Deleted')).toBeVisible()
  await poll(page, (c) => c.pj.doc.playlists[0].items.map((i) => i.id)).toEqual(['pi5', 'pi1', 'pi2', 'pi4', added])

  // every step is one undo step
  for (const want of [['pi5', 'pi1', 'pi2', 'pi3', 'pi4', added], ['pi5', 'pi1', 'pi2', 'pi3', 'pi4'], ['pi1', 'pi2', 'pi3', 'pi4', 'pi5']]) {
    await page.keyboard.press('Control+z')
    await poll(page, (c) => c.pj.doc.playlists[0].items.map((i) => i.id)).toEqual(want)
  }
})

test('playlist: a playlist cannot be added into itself', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'playlist')
  await page.evaluate(() => { window.__coop.rt.openPlaylist = 'pl_preshow' })
  await page.getByTestId('playlist-add').click()
  await expect(page.getByRole('menuitem', { name: 'Pre-show' })).toHaveCount(0) // not offered for itself
  await page.getByRole('menuitem', { name: 'Lobby Loop' }).click()
  await poll(page, (c) => c.pj.doc.playlists[1].items.at(-1)!.source).toEqual({ kind: 'playlist', id: 'pl_lobby' })
})

/** geometry of the Main Show tracks: x of a time, y of a layer row (page coordinates) */
async function geometry(page: Page) {
  const box = (await page.getByTestId('clip-c_intro').boundingBox())! // c_intro: start 0, 42 s long, layer 1
  const pps = box.width / 42
  const x0 = box.x - 12 // PAD
  return { pps, x: (t: number) => x0 + t * pps, y: (row: number) => box.y - 8 + row * 64 + 32 }
}
const clip = (page: Page, id: string) => state(page, (c, i) => { const x = c.pj.doc.timelines[0].clips.find((k) => k.id === i); return x && { start: +x.start.toFixed(2), len: +((x.out - x.in) / x.speed).toFixed(2), layer: x.layerId } }, id)

test('timeline: add a clip by drag, move it, trim it, split it, delete it', async ({ page }) => {
  await boot(page, { fast: false }) // see above
  // stop the running show so the playhead stays where we put it
  await page.getByTestId('timeline-play').click()
  await poll(page, (c) => c.rt.play['timeline:tl_main'].playing).toBe(false)
  const g = await geometry(page)

  // ADD: drag Logo_Reveal (20 s) from the Asset Browser into the gap on layer 3 at ~110 s
  const before = await state(page, (c) => c.pj.doc.timelines[0].clips.map((k) => k.id))
  const tracks = page.getByTestId('clip-c_intro').locator('xpath=..')
  const tb = (await tracks.boundingBox())!
  await page.getByTestId('asset-row-a_logo').dragTo(tracks, { targetPosition: { x: g.x(110) - tb.x, y: g.y(2) - tb.y } })
  await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBe(before.length + 1)
  const id = (await state(page, (c) => c.pj.doc.timelines[0].clips.map((k) => k.id))).find((k) => !before.includes(k))!
  const added = (await clip(page, id))!
  expect(added.layer).toBe('l3')
  expect(added.len).toBe(20)
  expect(Math.abs(added.start - 110)).toBeLessThan(4) // snapping may pull it to a nearby edge
  const el = page.getByTestId(`clip-${id}`)
  await expect(el).toHaveAttribute('data-selected', 'true')

  // MOVE: drag the clip body 5 s to the right
  let b = (await el.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + 2.5 * g.pps, b.y + b.height / 2, { steps: 4 })
  await page.mouse.move(b.x + b.width / 2 + 5 * g.pps, b.y + b.height / 2, { steps: 4 })
  await page.mouse.up()
  await poll(page, (c, i) => +c.pj.doc.timelines[0].clips.find((k) => k.id === i)!.start.toFixed(2), 10_000, id).not.toBe(added.start)
  const moved = (await clip(page, id))!
  expect(Math.abs(moved.start - (added.start + 5))).toBeLessThan(1)

  // TRIM: drag the out edge 6 s to the left (Alt = no snapping)
  b = (await el.boundingBox())!
  await page.keyboard.down('Alt')
  await page.mouse.move(b.x + b.width - 3, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width - 3 - 3 * g.pps, b.y + b.height / 2, { steps: 4 })
  await page.mouse.move(b.x + b.width - 3 - 6 * g.pps, b.y + b.height / 2, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await poll(page, (c, i) => Math.round((c.pj.doc.timelines[0].clips.find((k) => k.id === i)!.out - c.pj.doc.timelines[0].clips.find((k) => k.id === i)!.in)), 10_000, id).toBe(14)
  expect((await clip(page, id))!.start).toBe(moved.start) // trimming the end keeps the start

  // SPLIT: playhead into the middle of the clip (click the ruler), S splits the selected clip
  const mid = moved.start + 7
  const ruler = page.getByTitle('Click or drag to move the playhead')
  const rb = (await ruler.boundingBox())!
  b = (await el.boundingBox())! // the view may have scrolled to keep the selection visible: measure from the clip
  await ruler.click({ position: { x: b.x + 7 * g.pps - rb.x, y: rb.height / 2 }, modifiers: ['Shift'] }) // Shift = no snapping
  await poll(page, (c) => Math.round(c.rt.play['timeline:tl_main'].time)).toBe(Math.round(mid))
  await el.click()
  await page.keyboard.press('s')
  await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBe(before.length + 2)
  const halves = await state(page, (c, n) => c.pj.doc.timelines[0].clips.filter((k) => k.name === n).map((k) => +((k.out - k.in) / k.speed).toFixed(1)).sort(), 'Logo_Reveal.mov')
  // c_logo1 (20 s on layer 2) has the same name; the two halves add up to the trimmed 14 s
  expect(halves.filter((l) => l !== 20).reduce((s, l) => s + l, 0)).toBeCloseTo(14, 0)

  // DELETE: the right half, with the keyboard → toast + undo
  const right = await state(page, (c, i) => c.pj.doc.timelines[0].clips.filter((k) => k.layerId === 'l3' && k.name === 'Logo_Reveal.mov' && k.id !== i)[0].id, id)
  await page.getByTestId(`clip-${right}`).click()
  await page.keyboard.press('Delete')
  await expect(toast(page, 'Deleted Logo_Reveal.mov')).toBeVisible()
  await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBe(before.length + 1)

  // undo walks back: delete → split → trim → move → add (one labelled step each, nothing in between)
  const steps: [string, number][] = [['Delete', before.length + 2], ['Split', before.length + 1], ['Trim', before.length + 1], ['Move', before.length + 1], ['Add', before.length]]
  for (const [label, n] of steps) {
    await poll(page, (c) => (c.pj as unknown as { undoLabel: string }).undoLabel).toBe(`${label} Logo_Reveal.mov`)
    await page.keyboard.press('Control+z')
    await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBe(n)
  }
})

test('timeline: Delete on a clip, Shift+Delete closes the gap', async ({ page }) => {
  await boot(page, { fast: false }) // see above
  await page.getByTestId('timeline-play').click()
  // ripple delete Intro (0–42 s on layer 1): Scene_02_Forest moves to 0
  await page.getByTestId('clip-c_intro').click()
  await page.keyboard.press('Shift+Delete')
  await expect(toast(page, 'Deleted Intro – Main and closed the gap')).toBeVisible()
  await poll(page, (c) => c.pj.doc.timelines[0].clips.find((k) => k.id === 'c_forest')!.start).toBe(0)
  await page.keyboard.press('Control+z')
  await poll(page, (c) => [c.pj.doc.timelines[0].clips.some((k) => k.id === 'c_intro'), c.pj.doc.timelines[0].clips.find((k) => k.id === 'c_forest')!.start]).toEqual([true, 42])
})

test('Ctrl+Z undoes the user\'s last edit, not a conversion that finished in the background', async ({ page }) => {
  // KNOWN ISSUE (core/store + media): finishJob() records "New version of …" with pj.commit, so a background
  // transcode lands on the user's undo stack; Ctrl+Z then reverts it (and snapshot undo of earlier user steps
  // silently drops it as well). Expected to fail until system commits stay out of the user history.
  test.fail()
  await boot(page)
  await page.getByTestId('timeline-loop').click() // user edit
  await poll(page, (c) => c.pj.doc.timelines[0].loop).toBe(true)
  await page.evaluate(() => { window.__coop.rt.timeScale = 400 }) // seeded queue finishes; Ambient_Hall gets v2
  await poll(page, (c) => c.pj.doc.assets.find((a) => a.id === 'a_ambient')!.currentVersion, 20_000).toBe(2)
  await page.getByTestId('timeline-pane').click({ position: { x: 600, y: 10 } })
  await page.keyboard.press('Control+z')
  await poll(page, (c) => [c.pj.doc.timelines[0].loop, c.pj.doc.assets.find((a) => a.id === 'a_ambient')!.currentVersion]).toEqual([false, 2])
})
