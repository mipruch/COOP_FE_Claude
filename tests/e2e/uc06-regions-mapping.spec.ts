// UC6 · Seskupení regionů / mapování výstupů: create regions, group them into a spanning group,
// connect PC outputs to them in the Mapping graph (handle → handle) and crop in Region Selection.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { boot, canvasPick, canvasPoint, poll, state, switchWorkspace } from './helpers'

/** bounding box once it stops moving (fit / auto-layout animate the viewport) */
async function settledBox(l: Locator) {
  let prev = ''
  await expect.poll(async () => { const b = JSON.stringify(await l.boundingBox()); const same = b === prev; prev = b; return same }, { intervals: [100] }).toBe(true)
  return (await l.boundingBox())!
}

/** drag a Vue Flow connection from one handle to another with the mouse */
async function connectHandles(page: Page, from: Locator, to: Locator) {
  const a = await settledBox(from), b = await settledBox(to)
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 })
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 })
  await page.mouse.up()
}

async function newRegions(page: Page) {
  await switchWorkspace(page, 'setup')
  const before = await state(page, (c) => c.pj.doc.regions.map((r) => r.id))
  await page.getByTestId('region-new').click()
  await page.getByTestId('region-new').click()
  await poll(page, (c) => c.pj.doc.regions.length).toBe(before.length + 2)
  return (await state(page, (c) => c.pj.doc.regions.map((r) => r.id))).filter((id) => !before.includes(id))
}

test('create two regions, group them, connect one output to both and crop each half', async ({ page }) => {
  await boot(page)
  const [r1, r2] = await newRegions(page)
  const names = await state(page, (c, ids) => ids.map((id) => c.pj.doc.regions.find((r) => r.id === id)!.name), [r1, r2])
  await expect(page.getByTestId(`region-row-${r1}`)).toContainText(names[0])
  await expect(page.getByTestId(`region-row-${r2}`)).toContainText('Not mapped') // new regions have no output yet

  // GROUP: click + Shift-click, then "Group 2" in the footer
  await page.getByTestId(`region-row-${r1}`).click()
  await page.getByTestId(`region-row-${r2}`).click({ modifiers: ['Shift'] })
  const groupBtn = page.getByTestId('regions-pane').getByTestId('region-group')
  await expect(groupBtn).toHaveText(/Group 2/)
  await groupBtn.click()
  const gid = await state(page, (c) => c.pj.doc.groups.at(-1)!.id)
  await poll(page, (c, ids) => ids.map((id) => c.pj.doc.regions.find((r) => r.id === id)!.groupId), 10_000, [r1, r2]).toEqual([gid, gid])
  await expect(page.getByTestId(`group-row-${gid}`)).toContainText('3840×1080') // spanning size
  const details = page.getByTestId('group-details')
  await expect(details.getByTestId(`group-member-${r1}`)).toBeVisible()
  await expect(details.getByTestId(`group-member-${r2}`)).toBeVisible()

  // MAP: in the Mapping workspace, drag MEDIA-SRV-01 DP 1 (3840×1080) to both members
  await switchWorkspace(page, 'mapping')
  await page.getByTestId('mapping-auto-layout').click()
  await page.getByTestId('mapping-fit').click()
  const graph = page.getByTestId('mapping-pane')
  await expect(graph.getByTestId(`node-member-${r1}`)).toBeVisible()
  await connectHandles(page, graph.getByTestId('handle-o_srv_1'), graph.getByTestId(`handle-${r1}`))
  await poll(page, (c, r) => c.pj.doc.mappings.filter((m) => m.regionId === r).map((m) => m.outputId), 10_000, r1).toEqual(['o_srv_1'])
  await connectHandles(page, graph.getByTestId('handle-o_srv_1'), graph.getByTestId(`handle-${r2}`))
  await poll(page, (c, r) => c.pj.doc.mappings.filter((m) => m.regionId === r).map((m) => m.outputId), 10_000, r2).toEqual(['o_srv_1'])
  const [m1, m2] = await state(page, (c, ids) => ids.map((r) => c.pj.doc.mappings.find((m) => m.regionId === r)!.id), [r1, r2])

  // CROP: the 3840 px output is wider than each 1920 px region → "Match region size", then move right
  await graph.getByTestId(`node-member-${r1}`).click()
  const sel = page.getByTestId('region-selection-pane')
  await expect(sel).toContainText('Regions on MEDIA-SRV-01 DP 1')
  await expect(sel.getByTestId(`crop-tab-${m1}`)).toBeVisible()
  await expect(sel.getByTestId(`crop-tab-${m2}`)).toBeVisible()
  await sel.getByTestId(`crop-tab-${m1}`).click()
  await sel.getByTestId('crop-match').click()
  await poll(page, (c, id) => c.pj.doc.mappings.find((m) => m.id === id)!.crop, 10_000, m1).toEqual({ x: 0, y: 0, w: 0.5, h: 1 })
  await expect(sel.getByTestId('crop-match')).toHaveCount(0) // sizes match now

  await sel.getByTestId(`crop-tab-${m2}`).click()
  await sel.getByTestId('crop-match').click()
  // drag the crop rectangle to the right half of the output
  const rect = sel.getByTestId('crop-rect')
  const b = (await rect.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width, b.y + b.height / 2, { steps: 5 })
  await page.mouse.move(b.x + b.width * 1.6, b.y + b.height / 2, { steps: 5 }) // past the edge: clamped
  await page.mouse.up()
  await poll(page, (c, id) => c.pj.doc.mappings.find((m) => m.id === id)!.crop, 10_000, m2).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 })

  // a resize handle changes the size; Reset returns to the full output
  const h = (await sel.getByTestId('crop-handle-s').boundingBox())!
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + h.width / 2, h.y - b.height / 4, { steps: 5 })
  await page.mouse.up()
  await poll(page, (c, id) => Math.round(c.pj.doc.mappings.find((m) => m.id === id)!.crop.h * 4), 10_000, m2).toBe(3)
  await sel.getByTestId('crop-reset').click()
  await poll(page, (c, id) => c.pj.doc.mappings.find((m) => m.id === id)!.crop, 10_000, m2).toEqual({ x: 0, y: 0, w: 1, h: 1 })
})

test('the Mapping toolbar creates a region and an empty group; ungroup restores free regions', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  const regions = await state(page, (c) => c.pj.doc.regions.length)
  await page.getByTestId('mapping-new-region').click()
  await poll(page, (c) => c.pj.doc.regions.length).toBe(regions + 1)
  const rid = await state(page, (c) => c.pj.doc.regions.at(-1)!.id)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'region', id: rid })
  await expect(page.getByTestId('region-details')).toBeVisible()
  await expect(page.getByTestId('mapping-pane').locator(`[data-ref="region:${rid}"]`).first()).toBeVisible()

  // with the new region selected, "Group" wraps it into a group
  await page.getByTestId('mapping-new-group').click()
  const gid = await state(page, (c) => c.pj.doc.groups.at(-1)!.id)
  await poll(page, (c, r) => c.pj.doc.regions.find((x) => x.id === r)!.groupId, 10_000, rid).toBe(gid)

  // ungroup Stěna from the Regions & Feeds context menu: three free regions, Main Show layers lose the target
  await switchWorkspace(page, 'setup')
  await page.getByTestId('group-row-g_stena').click({ button: 'right' })
  // .first(): the menu currently lists Ungroup twice (mapping + canvas commands) – see the known-issue test below
  await page.getByTestId('context-menu').getByRole('menuitem', { name: 'Ungroup' }).first().click()
  await poll(page, (c) => c.pj.doc.groups.some((g) => g.id === 'g_stena')).toBe(false)
  await poll(page, (c) => ['r_left', 'r_center', 'r_right'].map((r) => c.pj.doc.regions.find((x) => x.id === r)!.groupId)).toEqual([null, null, null])
  await page.keyboard.press('Control+z')
  await poll(page, (c) => c.pj.doc.groups.find((g) => g.id === 'g_stena')?.regionIds).toEqual(['r_left', 'r_center', 'r_right'])
})

test('a group\'s context menu offers Ungroup once and a region\'s offers one Group command', async ({ page }) => {
  // KNOWN ISSUE (mapping × canvas): `region.ungroup` and `canvas.ungroup` both target groups with the same
  // title and shortcut (⌘⇧G); `region.group` / `canvas.group` both claim ⌘G. Expected to fail until merged.
  test.fail()
  await boot(page)
  await switchWorkspace(page, 'setup')
  await page.getByTestId('group-row-g_stena').click({ button: 'right' })
  await expect(page.getByTestId('context-menu').getByRole('menuitem', { name: /^Ungroup/ })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByTestId('region-row-r_1').click()
  await page.getByTestId('region-row-r_tv').click({ modifiers: ['Shift'] })
  await page.getByTestId('region-row-r_tv').click({ button: 'right' })
  await expect(page.getByTestId('context-menu').getByRole('menuitem', { name: /^Group 2 regions/ })).toHaveCount(1)
})


/** on-screen horizontal extent [left, right] of a region in the Canvas, found by hit-testing along its centre line */
async function extent(page: Page, id: string) {
  const c = await canvasPoint(page, { kind: 'region', id })
  const pane = (await page.getByTestId('canvas-pane').boundingBox())!
  // one round-trip: scan in the page
  return page.evaluate(({ id, y, x0, x1 }) => {
    const cv = (window as unknown as { __canvas: { pick(x: number, y: number): { id: string } | null } }).__canvas
    const hits: number[] = []
    for (let x = x0; x < x1; x += 2) if (cv.pick(x, y)?.id === id) hits.push(x)
    return hits.length ? [hits[0], hits[hits.length - 1]] : null
  }, { id, y: c.y, x0: pane.x + 2, x1: pane.x + pane.width - 2 })
}
const center = (page: Page, id: string) => canvasPoint(page, { kind: 'region', id })
const empty = async (page: Page) => { const b = (await page.getByTestId('canvas-pane').boundingBox())!; return { x: b.x + 10, y: b.y + 200 } }

test('Canvas: add two regions, pick them in the view, Group; nothing moves; click selects group, double-click drills in', async ({ page }) => {
  await boot(page)
  await page.getByTestId('canvas-mode-regions').click() // Regions mode: clicks select surfaces, not their clips
  await page.getByTestId('canvas-add-region').click()
  const a = await state(page, (c) => c.pj.doc.regions.at(-1)!.id)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'region', id: a })
  await page.getByTestId('canvas-add-region').click()
  const b = await state(page, (c) => c.pj.doc.regions.at(-1)!.id)
  expect(b).not.toBe(a)
  await expect(page.getByTestId(`canvas-label-${a}`)).toContainText(/Region \d/)
  await expect(page.getByTestId(`canvas-label-${b}`)).toContainText(/Region \d/)
  await page.getByTestId('canvas-fit').click() // new regions are placed right of everything: frame all

  // click A, Shift-click B in the WebGL view (hit-tested by the engine)
  const pa = await center(page, a), pb = await center(page, b)
  expect(await canvasPick(page, pa)).toEqual({ kind: 'region', id: a })
  expect(pb.x).toBeGreaterThan(pa.x) // placed to the right of everything
  await page.mouse.click(pa.x, pa.y)
  await page.keyboard.down('Shift')
  await page.mouse.click(pb.x, pb.y)
  await page.keyboard.up('Shift')
  await poll(page, (c) => c.rt.selection.map((s) => s.id).sort()).toEqual([a, b].sort())
  await expect(page.getByTestId('canvas-group')).toBeEnabled()

  const before = [await extent(page, a), await extent(page, b)]
  await page.getByTestId('canvas-group').click()
  await expect(page.getByTestId('toast').filter({ hasText: 'Grouped 2 regions' })).toBeVisible()
  const gid = await state(page, (c) => c.pj.doc.groups.at(-1)!.id)
  await poll(page, (c, g) => c.pj.doc.groups.find((x) => x.id === g)!.regionIds, 10_000, gid).toEqual([a, b])
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'group', id: gid })
  await expect(page.getByTestId(`canvas-label-${gid}`)).toContainText('Region Group')
  await expect(page.getByTestId('canvas-ungroup')).toBeVisible() // the toolbar offers Ungroup for a selected group
  // grouping does not move or resize anything on screen
  const after = [await extent(page, a), await extent(page, b)]
  for (const i of [0, 1]) for (const k of [0, 1]) expect(Math.abs(after[i]![k] - before[i]![k])).toBeLessThanOrEqual(3)

  // first click on a member selects the whole group (Figma-like); double-click drills into the region
  const e = await empty(page)
  await page.mouse.click(e.x, e.y)
  await poll(page, (c) => c.rt.primary).toBeNull()
  const qa = await center(page, a)
  await page.mouse.click(qa.x, qa.y)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'group', id: gid })
  await page.mouse.dblclick(qa.x, qa.y)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'region', id: a })

  // Ungroup from the canvas toolbar, then one undo step back
  await page.mouse.click(e.x, e.y)
  await page.mouse.click(qa.x, qa.y)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'group', id: gid })
  await page.getByTestId('canvas-ungroup').click()
  await poll(page, (c, g) => c.pj.doc.groups.some((x) => x.id === g), 10_000, gid).toBe(false)
  await page.keyboard.press('Control+z')
  await poll(page, (c, g) => c.pj.doc.groups.some((x) => x.id === g), 10_000, gid).toBe(true)
})

test('Canvas: grouping a rotated region keeps its footprint in the front view', async ({ page }) => {
  // KNOWN ISSUE (canvas): the Front 2D board ignores a top-level region's rotation, but once the region is a
  // group member its world pose (seed Region 1: 90° about Y) is applied, so it collapses to a sliver.
  test.fail()
  await boot(page)
  await page.getByTestId('canvas-mode-regions').click()
  await page.getByTestId('canvas-add-region').click()
  const a = await state(page, (c) => c.pj.doc.regions.at(-1)!.id)
  const before = await extent(page, 'r_1')
  await page.evaluate((id) => { window.__coop.rt.selection = [{ kind: 'region', id: 'r_1' }, { kind: 'region', id }] as never }, a)
  await page.getByTestId('canvas-group').click()
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_1')!.groupId).not.toBeNull()
  const after = await extent(page, 'r_1')
  expect(after).not.toBeNull()
  expect(Math.abs((after![1] - after![0]) - (before![1] - before![0]))).toBeLessThanOrEqual(3)
})
