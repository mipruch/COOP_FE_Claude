// Canvas feedback round 1: Media vs Regions picking, body drag + Shift axis lock, snapping, marquee,
// Space = play/pause, Live output locks regions only, black empty regions, 2D group layouts with blend zones,
// layer drag-to-assign and select all. State via window.__coop, screen points via window.__canvas.
import { expect, test, type Page } from '@playwright/test'
import { boot, canvasPoint, dragToCanvas, poll, state, toast } from './helpers'

type P = { x: number; y: number }
type Ref = { kind: string; id: string } | null
interface CanvasDev { target(x: number, y: number): Ref; hover(): Ref; blends(): string[] }
const dev = <T>(page: Page, fn: (c: CanvasDev, arg: P) => T, p: P = { x: 0, y: 0 }) =>
  page.evaluate(`(${fn.toString()})(window.__canvas, ${JSON.stringify(p)})`) as Promise<T>
const target = (page: Page, p: P) => dev(page, (c, a) => c.target(a.x, a.y), p)

/** a left-drag with the mouse (optionally holding Shift / Control the whole time) */
async function drag(page: Page, from: P, to: P, keys: ('Shift' | 'Control')[] = []) {
  await page.mouse.move(from.x, from.y)
  for (const k of keys) await page.keyboard.down(k)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  for (const k of keys) await page.keyboard.up(k)
}
/** a new empty region on the board, framed; returns its id and screen centre */
async function newRegion(page: Page) {
  await page.getByTestId('canvas-add-region').click()
  const id = await state(page, (c) => c.pj.doc.regions.at(-1)!.id)
  await page.getByTestId('canvas-fit').click()
  return { id, p: await canvasPoint(page, { kind: 'region', id }) }
}
/** screen px per region px */
const zoom = async (page: Page) => Number((await page.getByTestId('canvas-zoom').textContent())!.replace(/\D/g, '')) / 100
/** a point on a 1920×1080 surface away from its centre (the gizmo's axis handles sit on the centre) */
async function body(page: Page, id: string) {
  const c = await canvasPoint(page, { kind: 'region', id }), z = await zoom(page)
  return { x: c.x - 0.3 * 1920 * z, y: c.y + 0.3 * 1080 * z }
}
/** boot with Main Show paused at 01:00 (Stěna and Region 1 have clips then; the seeded show keeps playing otherwise) */
async function bootStill(page: Page) {
  await boot(page)
  await page.evaluate(() => Object.assign(window.__coop.rt.play['timeline:tl_main'], { playing: false, time: 60 }))
}
const pose = (page: Page, id: string) => state(page, (c, i) => c.pj.doc.regions.find((r) => r.id === i)!.pose.pos, id)
const emptyBelow = async (page: Page, x: number) => { const b = (await page.getByTestId('canvas-pane').boundingBox())!; return { x, y: b.y + b.height - 50 } }

test('Media mode picks and hovers only content, Regions mode only surfaces', async ({ page }) => {
  await bootStill(page)
  const { id: empty, p: pe } = await newRegion(page)
  const pc = await canvasPoint(page, { kind: 'region', id: 'r_center' })
  // Media (default): content under the point is a clip; an empty region has nothing to pick
  expect(await target(page, pc)).toMatchObject({ kind: 'clip' })
  expect(await target(page, pe)).toBeNull()
  await page.mouse.move(pe.x, pe.y)
  await page.mouse.click(pe.x, pe.y)
  await poll(page, (c) => c.rt.primary).toBeNull() // clicking a region without content clears, never selects it
  await page.mouse.move(pc.x, pc.y, { steps: 3 })
  await expect.poll(() => dev(page, (c) => c.hover()?.kind)).toBe('clip')
  await page.mouse.click(pc.x, pc.y)
  await poll(page, (c) => c.rt.primary?.kind).toBe('clip')

  // Regions: surfaces only, never media
  await page.getByTestId('canvas-mode-regions').click()
  expect(await target(page, pc)).toEqual({ kind: 'region', id: 'r_center' })
  await page.mouse.move(pe.x, pe.y, { steps: 3 })
  await expect.poll(() => dev(page, (c) => c.hover())).toEqual({ kind: 'region', id: empty })
  await page.mouse.click(pc.x, pc.y)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'group', id: 'g_stena' })
})

test('drag a region by its body (Shift locks the axis, one undo step); drag media in Media mode', async ({ page }) => {
  await bootStill(page)
  await page.getByTestId('canvas-mode-regions').click()
  const { id } = await newRegion(page)
  const p = await body(page, id)
  const p0 = await pose(page, id)
  await drag(page, p, { x: p.x + 90, y: p.y + 40 }, ['Shift']) // mostly right → only x changes
  const p1 = await pose(page, id)
  expect(p1.x).toBeGreaterThan(p0.x + 0.1)
  expect(p1.y).toBeCloseTo(p0.y, 5)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'region', id })
  await page.keyboard.press('Control+z')
  await poll(page, (c, i) => c.pj.doc.regions.find((r) => r.id === i)!.pose.pos.x, 10_000, id).toBeCloseTo(p0.x, 5)

  // a click without movement still just selects
  const q = await canvasPoint(page, { kind: 'region', id: 'r_tv' })
  await page.mouse.click(q.x, q.y)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'region', id: 'r_tv' })
  expect(await state(page, (c) => c.pj.canUndo)).toBe(true) // (the add-region step is still there)

  // Media mode: the body drag moves the clip's transform instead
  await page.getByTestId('canvas-mode-media').click()
  const pc = await body(page, 'r_center')
  const clip = (await target(page, pc))!.id
  await drag(page, pc, { x: pc.x + 120, y: pc.y + 10 }, ['Shift'])
  await poll(page, (c) => c.rt.primary?.kind).toBe('clip')
  const t = await state(page, (c, i) => c.pj.doc.timelines.flatMap((x) => x.clips).find((x) => x.id === i)!.transform.pos, clip)
  expect(t.x).toBeGreaterThan(50)
  expect(t.y).toBe(0)
  await page.keyboard.press('Control+z')
  await poll(page, (c, i) => c.pj.doc.timelines.flatMap((x) => x.clips).find((x) => x.id === i)!.transform.pos.x, 10_000, clip).toBe(0)
})

test('moving snaps to neighbours within ~8 px; Ctrl moves freely', async ({ page }) => {
  await boot(page)
  await page.getByTestId('canvas-mode-regions').click()
  const { id } = await newRegion(page) // placed level with everything (centre y 1.6)
  const p = await body(page, id)
  await drag(page, p, { x: p.x, y: p.y + 6 })
  await poll(page, (c, i) => c.pj.doc.regions.find((r) => r.id === i)!.pose.pos.y, 10_000, id).toBeCloseTo(1.6, 5) // snapped back
  await drag(page, p, { x: p.x, y: p.y + 6 }, ['Control'])
  expect((await pose(page, id)).y).toBeLessThan(1.59)
})

test('drag on empty space draws a marquee: groups / regions in Regions mode, clips in Media mode; Shift adds', async ({ page }) => {
  await bootStill(page)
  await page.getByTestId('canvas-mode-regions').click()
  const pc = await canvasPoint(page, { kind: 'region', id: 'r_center' })
  const pt = await canvasPoint(page, { kind: 'region', id: 'r_tv' })
  const from = await emptyBelow(page, pc.x - 10)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(pc.x + 10, pc.y, { steps: 6 })
  await expect(page.getByTestId('canvas-marquee')).toBeVisible()
  await page.mouse.up()
  await expect(page.getByTestId('canvas-marquee')).toHaveCount(0)
  await poll(page, (c) => c.rt.selection).toEqual([{ kind: 'group', id: 'g_stena' }])
  await drag(page, await emptyBelow(page, pt.x), pt, ['Shift'])
  await poll(page, (c) => c.rt.selection).toEqual([{ kind: 'group', id: 'g_stena' }, { kind: 'region', id: 'r_tv' }])

  await page.getByTestId('canvas-mode-media').click()
  await drag(page, from, { x: pc.x + 10, y: pc.y })
  await poll(page, (c) => c.rt.selection.length > 0 && c.rt.selection.every((s) => s.kind === 'clip')).toBe(true)
})

test('Space toggles playback while the canvas is focused', async ({ page }) => {
  await boot(page)
  const e = await emptyBelow(page, (await canvasPoint(page, { kind: 'region', id: 'r_center' })).x)
  await page.mouse.click(e.x, e.y)
  await poll(page, (c) => c.rt.focusedPanel).toBe('canvas')
  const playing = () => state(page, (c) => !!c.rt.play['timeline:tl_main']?.playing)
  const before = await playing()
  await page.keyboard.press('Space')
  await expect.poll(playing).toBe(!before)
  await page.keyboard.press('Space')
  await expect.poll(playing).toBe(before)
})

test('Live output locks regions; media edits go straight on air', async ({ page }) => {
  await bootStill(page)
  await page.getByTestId('mode-preview').click()
  await page.getByTestId('canvas-live-output').click()
  await expect(page.getByTestId('canvas-live-badge')).toContainText('LIVE OUTPUT · media edits go on air')
  await expect(page.getByTestId('canvas-add-region')).toBeDisabled()
  await expect(page.getByTestId('canvas-group')).toBeDisabled()

  // regions: no body drag (it draws a marquee), no region menu, no delete
  await page.getByTestId('canvas-mode-regions').click()
  const pt = await body(page, 'r_tv')
  const before = await state(page, (c) => c.pj.liveDoc.regions.find((r) => r.id === 'r_tv')!.pose.pos)
  await drag(page, pt, { x: pt.x + 80, y: pt.y })
  expect(await state(page, (c) => c.pj.liveDoc.regions.find((r) => r.id === 'r_tv')!.pose.pos)).toEqual(before)
  await page.mouse.click(pt.x, pt.y, { button: 'right' })
  await expect(toast(page, 'Regions are locked in Live output').first()).toBeVisible()
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  await page.mouse.click(pt.x, pt.y)
  await page.keyboard.press('Delete')
  await poll(page, (c) => c.pj.doc.regions.some((r) => r.id === 'r_tv')).toBe(true)

  // media: a drag edits the live document right away (hot edit), undo restores both
  await page.getByTestId('canvas-mode-media').click()
  const pc = await body(page, 'r_center')
  const clip = (await target(page, pc))!.id
  await drag(page, pc, { x: pc.x + 120, y: pc.y }, ['Shift'])
  await poll(page, (c, i) => [c.pj.doc, c.pj.liveDoc].map((d) => d.timelines.flatMap((t) => t.clips).find((x) => x.id === i)!.transform.pos.x > 50), 10_000, clip).toEqual([true, true])
  // nothing pending in the timeline: it went straight on air (a finished background transcode may add an asset)
  expect(await state(page, (c) => c.pj.pending.filter((k) => !k.startsWith('assets:')))).toEqual([])
  await page.keyboard.press('Control+z')
  await poll(page, (c, i) => [c.pj.doc, c.pj.liveDoc].map((d) => d.timelines.flatMap((t) => t.clips).find((x) => x.id === i)!.transform.pos.x), 10_000, clip).toEqual([0, 0])
})

test('an empty region is black (no checkerboard)', async ({ page }) => {
  await boot(page)
  const { id } = await newRegion(page)
  await page.keyboard.press('Escape') // no selection outline / gizmo over it
  await poll(page, (c) => c.rt.primary).toBeNull()
  const p = await body(page, id) // clear of the "No content" text
  const at = { x: Math.round(p.x), y: Math.round(p.y) }
  await page.mouse.move(0, 0)
  const png = (await page.screenshot({ clip: { x: at.x - 4, y: at.y - 4, width: 8, height: 8 } })).toString('base64')
  const max = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0)
    return Math.max(...g.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 !== 3))
  }, png)
  expect(max).toBeLessThan(8) // the old checkerboard was #141414 / #1d1d1d
})

test('group members in any 2D layout: a vertical stack is one tall frame, overlaps show blend zones', async ({ page }) => {
  await bootStill(page)
  const stack = (gap: number) => page.evaluate((g) => (window.__coop.pj as unknown as { commit(l: string, fn: (d: typeof window.__coop.pj.doc) => void): void })
    .commit('Stack', (d) => ['r_left', 'r_center', 'r_right'].forEach((id, i) => { const r = d.regions.find((x) => x.id === id)!; r.pose.pos.x = 0; r.pose.pos.y = (1 - i) * g })), gap)
  await stack(1.08)
  await page.getByTestId('canvas-fit').click()
  const pts = [] as P[]
  for (const id of ['r_left', 'r_center', 'r_right']) pts.push(await canvasPoint(page, { kind: 'region', id }))
  expect(Math.abs(pts[0].x - pts[2].x)).toBeLessThan(2)
  expect(pts[0].y).toBeLessThan(pts[1].y)
  expect(pts[1].y).toBeLessThan(pts[2].y)
  for (const p of pts) expect(await target(page, p)).toMatchObject({ kind: 'clip' }) // the group's content spans all three
  expect(await dev(page, (c) => c.blends())).toEqual([])
  await stack(0.84) // 240 px overlap between neighbours
  await expect.poll(() => dev(page, (c) => c.blends())).toEqual(['Blend 240 px', 'Blend 240 px'])
  // a new member goes right of the bounding box, top-aligned
  await page.evaluate(() => window.__coop.run('canvas.addRegionToGroup', { kind: 'group', id: 'g_stena' }))
  const m = await state(page, (c) => c.pj.doc.regions.at(-1)!.pose.pos)
  expect([Math.round(m.x * 1000), Math.round(m.y * 1000)]).toEqual([1920, 840])
})

test('dragging a layer header onto a region / group routes the layer there', async ({ page }) => {
  await boot(page)
  const grip = (l: string) => page.getByTestId(`layer-${l}`).locator('[draggable="true"]')
  await dragToCanvas(page, grip('l4'), await canvasPoint(page, { kind: 'region', id: 'r_tv' }))
  await poll(page, (c) => c.pj.doc.timelines[0].layers.find((l) => l.id === 'l4')!.target).toEqual({ kind: 'region', id: 'r_tv' })
  await dragToCanvas(page, grip('l3'), await canvasPoint(page, { kind: 'region', id: 'r_center' })) // a member stands for its group
  await poll(page, (c) => c.pj.doc.timelines[0].layers.find((l) => l.id === 'l3')!.target).toEqual({ kind: 'group', id: 'g_stena' })
})

test('select all in the canvas: regions and groups, or the clips on screen', async ({ page }) => {
  await bootStill(page)
  const e = await emptyBelow(page, (await canvasPoint(page, { kind: 'region', id: 'r_center' })).x)
  await page.mouse.click(e.x, e.y)
  await page.keyboard.press('Control+a')
  await poll(page, (c) => c.rt.selection.length > 0 && c.rt.selection.every((s) => s.kind === 'clip')).toBe(true)
  await page.getByTestId('canvas-mode-regions').click()
  await page.mouse.click(e.x, e.y)
  await page.keyboard.press('Control+a')
  await poll(page, (c) => c.rt.selection.length).toBe(await state(page, (c) => c.pj.doc.regions.length + c.pj.doc.groups.length))
})
