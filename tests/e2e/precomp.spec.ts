// Precomps (nesting): a timeline or playlist dragged into Main Show becomes a clip that can be trimmed,
// split and stepped into; containers that would contain themselves (directly or not) are refused.
import { expect, test, type Page } from '@playwright/test'
import { boot, poll, showTab, state, toast } from './helpers'

/** page geometry of the open timeline, measured from a known clip: x of a time, y of a layer row */
async function geometry(page: Page, clipId: string, start: number, length: number) {
  const box = (await page.getByTestId(`clip-${clipId}`).boundingBox())!
  const pps = box.width / length
  const x0 = box.x - start * pps
  return { pps, x: (t: number) => x0 + t * pps, y: (row: number) => box.y - 8 + row * 64 + 32 }
}
/** drag a browser row into the open timeline at time t on layer row `row` */
async function dropInto(page: Page, from: string, g: Awaited<ReturnType<typeof geometry>>, t: number, row: number) {
  const tracks = page.locator('[data-clip]').first().locator('xpath=..')
  const tb = (await tracks.boundingBox())!
  await page.getByTestId(from).dragTo(tracks, { targetPosition: { x: g.x(t) - tb.x, y: g.y(row) - tb.y } })
}
const clipsOf = (page: Page, tl: string) => state(page, (c, id) => c.pj.doc.timelines.find((t) => t.id === id)!.clips.length, tl)
const nested = (page: Page, kind: string) => state(page, (c, k) => c.pj.doc.timelines[0].clips.filter((x) => x.source.kind === k && x.layerId === 'l1')
  .map((x) => ({ id: x.id, start: +x.start.toFixed(1), in: +x.in.toFixed(1), out: +x.out.toFixed(1) })).sort((a, b) => a.start - b.start), kind)

async function pause(page: Page) {
  await page.getByTestId('timeline-play').click()
  await poll(page, (c) => c.rt.play['timeline:tl_main'].playing).toBe(false)
}

test('a timeline as a clip: drop Rehearsal into Main Show, trim it, split it, step in and out', async ({ page }) => {
  await boot(page, { fast: false }) // the undo labels below must not be interleaved with background commits
  await pause(page)
  await showTab(page, 'timelines')
  const g = await geometry(page, 'c_intro', 0, 42)

  // DROP: Rehearsal (120 s) after Scene_02_Forest on layer 1 (free from 113 s)
  const before = await clipsOf(page, 'tl_main')
  await dropInto(page, 'timeline-row-tl_rehearsal', g, 125, 0)
  await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBe(before + 1)
  let [pre] = await nested(page, 'timeline')
  expect(pre.out - pre.in).toBe(120)
  expect(Math.abs(pre.start - 125)).toBeLessThan(4) // snapping may pull it to a nearby edge
  const el = page.getByTestId(`clip-${pre.id}`)
  await expect(el).toContainText('Rehearsal')
  await expect(el).toHaveAttribute('data-selected', 'true')
  await poll(page, (c) => c.pj.undoLabel).toBe('Add Rehearsal')

  // TRIM: the in edge 10 s to the right (Alt = no snapping) → starts 10 s later, 10 s into Rehearsal
  let b = (await el.boundingBox())!
  await page.keyboard.down('Alt')
  await page.mouse.move(b.x + 3, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 3 + 5 * g.pps, b.y + b.height / 2, { steps: 4 })
  await page.mouse.move(b.x + 3 + 10 * g.pps, b.y + b.height / 2, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await poll(page, (c, id) => Math.round(c.pj.doc.timelines[0].clips.find((x) => x.id === id)!.in), 10_000, pre.id).toBe(10)
  const trimmed = (await nested(page, 'timeline'))[0]
  expect(trimmed.start - pre.start).toBeCloseTo(trimmed.in, 0) // the in edge moved, the content stayed in place
  expect(trimmed.out).toBe(120)
  await poll(page, (c) => c.pj.undoLabel).toBe('Trim Rehearsal')
  pre = trimmed

  // SPLIT: playhead 30 s into the clip (Shift-click on the ruler = no snapping), S
  const ruler = page.getByTitle('Click or drag to move the playhead')
  const rb = (await ruler.boundingBox())!
  b = (await el.boundingBox())!
  await ruler.click({ position: { x: b.x + 30 * g.pps - rb.x, y: rb.height / 2 }, modifiers: ['Shift'] })
  await poll(page, (c) => Math.round(c.rt.play['timeline:tl_main'].time)).toBe(Math.round(pre.start + 30))
  await el.click()
  await page.keyboard.press('s')
  await expect.poll(async () => (await nested(page, 'timeline')).length).toBe(2)
  const [left, right] = await nested(page, 'timeline')
  expect(left.in).toBe(10)
  expect(Math.abs(left.out - 40)).toBeLessThan(0.6) // split 30 s into the clip, 10 s into Rehearsal
  expect(right.in).toBe(left.out) // the right half continues where the left one stops
  expect(right.out).toBe(120)
  await poll(page, (c) => c.pj.undoLabel).toBe('Split Rehearsal')

  // STEP INTO: double-click → Rehearsal opens in place with a breadcrumb back to Main Show
  await page.getByTestId(`clip-${left.id}`).dblclick()
  await poll(page, (c) => c.rt.openTimeline).toEqual(['tl_main', 'tl_rehearsal'])
  const crumb = page.getByTestId('timeline-breadcrumb')
  await expect(crumb).toContainText('Main Show')
  await expect(crumb).toContainText('Rehearsal')
  await expect(page.getByTestId('clip-c_r1')).toBeVisible()
  await expect(page.getByTestId('clip-c_intro')).toHaveCount(0)

  // STEP OUT with the keyboard (Ctrl+↑), back in with Ctrl+↓ on the right half, out via the breadcrumb
  await page.keyboard.press('Control+ArrowUp')
  await poll(page, (c) => c.rt.openTimeline).toEqual(['tl_main'])
  await page.getByTestId(`clip-${right.id}`).click()
  await page.keyboard.press('Control+ArrowDown')
  await poll(page, (c) => c.rt.openTimeline).toEqual(['tl_main', 'tl_rehearsal'])
  await crumb.getByRole('button', { name: 'Main Show' }).click()
  await poll(page, (c) => c.rt.openTimeline).toEqual(['tl_main'])
  await expect(page.getByTestId(`clip-${right.id}`)).toBeVisible()

  // undo walks back split → trim → add
  for (const [label, after] of [['Split Rehearsal', [10]], ['Trim Rehearsal', [0]], ['Add Rehearsal', []]] as const) {
    await poll(page, (c) => c.pj.undoLabel).toBe(label)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await nested(page, 'timeline')).map((x) => x.in)).toEqual(after)
  }
  expect(await clipsOf(page, 'tl_main')).toBe(before)
})

test('a playlist as a clip: drop Lobby Loop into Main Show, step into it opens the Playlist editor', async ({ page }) => {
  await boot(page)
  await pause(page)
  const g = await geometry(page, 'c_intro', 0, 42)
  const len = await state(page, (c) => c.pj.doc.playlists[0].items.length)
  expect(len).toBe(5)
  await showTab(page, 'timelines')

  await dropInto(page, 'playlist-row-pl_lobby', g, 125, 0)
  await expect.poll(async () => (await nested(page, 'playlist')).length).toBe(1)
  const [clip] = await nested(page, 'playlist')
  // one full pass of the playlist: item durations of the current versions, stills held for `hold`
  const total = await state(page, (c) => c.pj.doc.playlists[0].items.reduce((s, it) => {
    const a = c.pj.doc.assets.find((x) => x.id === it.source.id)!
    return s + (it.hold ?? (a.versions.find((v) => v.n === a.currentVersion) ?? a.versions.at(-1))!.duration!)
  }, 0))
  expect(clip.out - clip.in).toBeCloseTo(total, 0)
  await expect(page.getByTestId(`clip-${clip.id}`)).toContainText('Lobby Loop')

  // the context menu offers "Step into" for nested clips
  await page.getByTestId(`clip-${clip.id}`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Step into/ }).click()
  await poll(page, (c) => c.rt.openPlaylist).toBe('pl_lobby')
  await expect(page.getByTestId('playlist-pane')).toBeVisible()
  await expect(page.getByTestId('playlist-pane')).toContainText('Lobby Loop')
  await expect(page.getByTestId('playlist-pane')).toContainText('5 items')
})

test('nesting that would loop forever is refused (timelines and playlists), without an undo step', async ({ page }) => {
  await boot(page, { fast: false })
  await pause(page)
  await showTab(page, 'timelines')

  // open Rehearsal: it cannot contain itself
  await page.getByTestId('timeline-row-tl_rehearsal').dblclick()
  await poll(page, (c) => c.rt.openTimeline).toEqual(['tl_rehearsal'])
  let g = await geometry(page, 'c_r1', 0, 20)
  await dropInto(page, 'timeline-row-tl_rehearsal', g, 70, 0)
  await expect(toast(page, "Can't put Rehearsal inside Rehearsal")).toContainText('A timeline cannot contain itself.')
  expect(await clipsOf(page, 'tl_rehearsal')).toBe(2)

  // Main Show inside Rehearsal is fine …
  await dropInto(page, 'timeline-row-tl_main', g, 70, 0)
  await poll(page, (c) => c.pj.doc.timelines[1].clips.map((x) => x.source.id)).toContain('tl_main')
  await poll(page, (c) => c.pj.undoLabel).toBe('Add Main Show')

  // … but then Rehearsal inside Main Show would loop: Main Show → Rehearsal → Main Show
  await page.getByTestId('timeline-row-tl_main').dblclick()
  await poll(page, (c) => c.rt.openTimeline).toEqual(['tl_main'])
  const before = await clipsOf(page, 'tl_main')
  g = await geometry(page, 'c_intro', 0, 42)
  await dropInto(page, 'timeline-row-tl_rehearsal', g, 125, 0)
  await expect(toast(page, "Can't put Rehearsal inside Main Show")).toContainText('Rehearsal already contains Main Show, so this would loop forever.')
  expect(await clipsOf(page, 'tl_main')).toBe(before)
  expect(await state(page, (c) => c.pj.undoLabel)).toBe('Add Main Show') // the refusal left no undo step

  // playlists: Main Show contains Lobby Loop, so Lobby Loop cannot contain Main Show
  await page.getByTestId('timelines-pane').getByTestId('playlist-row-pl_lobby').dblclick()
  await expect(page.getByTestId('playlist-pane')).toContainText('Lobby Loop')
  await page.getByTestId('playlist-add').click()
  // the + menu offers only what can go in: not Lobby Loop itself, nor Main Show / Rehearsal (they contain it)
  await expect(page.getByRole('menuitem', { name: 'Logo_Reveal.mov' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Rehearsal' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Main Show' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Lobby Loop' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Logo_Reveal.mov' })).toHaveCount(0)
  expect(await state(page, (c) => c.pj.doc.playlists[0].items.length)).toBe(5)
  expect(await state(page, (c) => c.pj.undoLabel)).toBe('Add Main Show') // no empty "Add to Lobby Loop" step
})
