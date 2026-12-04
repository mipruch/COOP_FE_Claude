// UC6 · Seskupení regionů / mapování výstupů: create regions, group them into a spanning group,
// connect PC outputs to them in the Mapping graph (handle → handle) and crop in Region Selection.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { boot, poll, state, switchWorkspace } from './helpers'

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
  await page.getByTestId('context-menu').getByRole('menuitem', { name: 'Ungroup' }).click()
  await poll(page, (c) => c.pj.doc.groups.some((g) => g.id === 'g_stena')).toBe(false)
  await poll(page, (c) => ['r_left', 'r_center', 'r_right'].map((r) => c.pj.doc.regions.find((x) => x.id === r)!.groupId)).toEqual([null, null, null])
  await page.keyboard.press('Control+z')
  await poll(page, (c) => c.pj.doc.groups.find((g) => g.id === 'g_stena')?.regionIds).toEqual(['r_left', 'r_center', 'r_right'])
})
