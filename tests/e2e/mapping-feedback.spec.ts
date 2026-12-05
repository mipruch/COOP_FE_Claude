// Feedback round 1 · Mapping & Devices: node previews (aspect, no blink, full stack), Region Selection (real region
// frame, crop outside the port), output resolution, box select, Add PC / display, list footers, Shift range,
// select all, layer drop to assign.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { boot, choose, poll, state, switchWorkspace } from './helpers'

/** run an edit through the project store (one undo step), like a pane would */
const commit = (page: Page, fn: string) => page.evaluate(`window.__coop.pj.commit('test', (d) => { ${fn} })`)
const select = (page: Page, ref: { kind: string; id: string }) => page.evaluate(`window.__coop.rt.select(${JSON.stringify(ref)})`)

/** pixels of a LiveThumb canvas: data URL, and whether anything visible is drawn */
async function sample(l: Locator) {
  return l.evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let lit = 0
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] + d[i + 1] + d[i + 2] > 30) lit++
    return { url: c.toDataURL(), lit, w: c.width, h: c.height }
  })
}
/** mean brightness of one pixel row of a canvas (0..1 of its height) */
const rowLight = (l: Locator, at: number) => l.evaluate((c: HTMLCanvasElement, y) => {
  const d = c.getContext('2d')!.getImageData(0, Math.min(c.height - 1, Math.floor(c.height * y)), c.width, 1).data
  let s = 0
  for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]
  return s / (d.length / 4)
}, at)

/** bounding box once it stops moving (auto-layout animates the viewport) */
async function settledBox(l: Locator) {
  let prev = ''
  await expect.poll(async () => { const b = JSON.stringify(await l.boundingBox()); const same = b === prev; prev = b; return same }, { intervals: [200] }).toBe(true)
  return (await l.boundingBox())!
}
const node = (page: Page, id: string) => page.getByTestId('mapping-pane').getByTestId(`node-${id}`)
const thumbOf = (l: Locator) => l.getByTestId('live-thumb').first()

test('1 · 3 · 4 · previews keep the resolution aspect, draw the region frame with its scaling; Region Selection shows it squeezed', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  // 16:9 region, 32:9 output
  const r1 = await thumbOf(node(page, 'r_1')).boundingBox()
  expect(r1!.width / r1!.height).toBeCloseTo(16 / 9, 1)
  await commit(page, "d.graph.positions['pc:pc_srv'] = { x: 40, y: 20 }")
  const srv = await thumbOf(node(page, 'pc_srv')).boundingBox()
  expect(srv!.width / srv!.height).toBeCloseTo(3840 / 1080, 0)

  // a portrait 1920×3240 region in fit mode: the node preview is portrait, the Full HD media letterboxed in it
  await commit(page, "const r = d.regions.find((x) => x.id === 'r_1'); r.width = 1920; r.height = 3240; r.scaling = 'fit'")
  await expect.poll(async () => { const b = (await thumbOf(node(page, 'r_1')).boundingBox())!; return Math.abs(b.width / b.height - 1920 / 3240) < 0.02 }).toBe(true)
  const t = thumbOf(node(page, 'r_1'))
  await expect.poll(() => rowLight(t, 0.5)).toBeGreaterThan(60) // media in the middle
  expect(await rowLight(t, 0.03)).toBeLessThan(5) // black bars above / below
  expect(await rowLight(t, 0.97)).toBeLessThan(5)

  // Region Selection of the 1080p port: the box shows that portrait frame squeezed (bars stay), plus the "scaled" warning
  await select(page, { kind: 'mapping', id: 'm4' })
  const sel = page.getByTestId('region-selection-pane')
  await expect(sel.getByTestId('crop-rect')).toContainText('area 1920×1080 – scaled')
  const box = sel.getByTestId('crop-rect').getByTestId('live-thumb')
  await expect.poll(() => rowLight(box, 0.5)).toBeGreaterThan(60)
  expect(await rowLight(box, 0.03)).toBeLessThan(5)

  // the whole stack is drawn: hiding the top layer (Particles) changes the preview
  await commit(page, "d.regions.find((x) => x.id === 'r_1').height = 1080")
  await page.evaluate(() => { Object.assign(window.__coop.rt.play['timeline:tl_main'], { playing: false, time: 60 }) }) // Particles over Finale
  await page.waitForTimeout(800)
  const both = await sample(thumbOf(node(page, 'r_1')))
  await commit(page, "d.timelines[0].layers.find((l) => l.id === 'l3').visible = false")
  await expect.poll(async () => (await sample(thumbOf(node(page, 'r_1')))).url !== both.url).toBe(true)
})

test('2 · a paused feed shows a steady preview (no blink)', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  await page.evaluate(() => { window.__coop.rt.play['timeline:tl_main'].playing = false })
  const t = thumbOf(node(page, 'g_stena'))
  await expect.poll(async () => (await sample(t)).lit).toBeGreaterThan(100)
  await page.waitForTimeout(1000) // let the paused decoders settle on their frame
  const a = await sample(t)
  await page.waitForTimeout(300)
  const b = await sample(t)
  expect(a.lit).toBeGreaterThan(100)
  expect(b.lit).toBeGreaterThan(100)
  expect(b.url).toBe(a.url)
})

test('5 · the region may hang outside the port; the outside is dimmed and warned', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  await select(page, { kind: 'mapping', id: 'm4' })
  const sel = page.getByTestId('region-selection-pane')
  const rect = sel.getByTestId('crop-rect')
  const b = (await rect.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.8, b.y + b.height / 2, { steps: 6 })
  await page.mouse.up()
  await poll(page, (c) => c.pj.doc.mappings.find((m) => m.id === 'm4')!.crop.x).toBeGreaterThan(0.2)
  await expect(sel.getByTestId('crop-outside')).toHaveText('Partly outside HDMI 2')
  await expect(sel.getByTestId('crop-port-mask')).toBeAttached()
  await expect(sel.getByTestId('crop-port-frame')).toBeAttached()
  // typed position: negative X is kept
  const x = sel.getByRole('textbox', { name: 'X px' })
  await x.fill('-300')
  await x.press('Enter')
  await poll(page, (c) => Math.round(c.pj.doc.mappings.find((m) => m.id === 'm4')!.crop.x * 1920)).toBe(-300)
  // "Match region size" keeps the position
  await state(page, (c) => (c.pj as unknown as { commit: (l: string, f: (d: typeof c.pj.doc) => void) => void }).commit('t', (d) => { d.mappings.find((m) => m.id === 'm4')!.crop.w = 0.5 }))
  await sel.getByTestId('crop-match').click()
  await poll(page, (c) => c.pj.doc.mappings.find((m) => m.id === 'm4')!.crop).toEqual({ x: -300 / 1920, y: 0, w: 1, h: 1 })
  // signal warnings still work
  await commit(page, "d.mappings.find((m) => m.id === 'm4').crop.w = 0.5")
  expect((await state(page, (c) => c.signal().regions.r_1.warnings)).join()).toContain('is 960×1080, region is 1920×1080')
})

test('6 · output resolution is editable in PC Details (one undo step, Mapping follows)', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  await select(page, { kind: 'pc', id: 'pc_hd' })
  const d = page.getByTestId('pc-details')
  const w = d.getByTestId('pc-output-w-o_hd_1').locator('input')
  await w.fill('3840')
  await w.press('Enter')
  await poll(page, (c) => c.pj.doc.pcs[0].outputs[0].width).toBe(3840)
  await expect(node(page, 'pc_hd')).toContainText('3840×1080')
  expect((await state(page, (c) => c.signal().regions.r_left.warnings)).join()).toContain('HDMI 1 is 3840×1080')
  const hz = d.getByTestId('pc-output-hz-o_hd_1').locator('input')
  await hz.fill('50')
  await hz.press('Enter')
  await expect(d.getByTestId('pc-output-o_hd_1')).toContainText('3840×1080 @ 50 Hz')
  await page.keyboard.press('Control+z')
  await poll(page, (c) => [c.pj.doc.pcs[0].outputs[0].width, c.pj.doc.pcs[0].outputs[0].hz]).toEqual([3840, 60])
  await choose(page, 'pc-output-preset-o_hd_1', '1280×720')
  await poll(page, (c) => [c.pj.doc.pcs[0].outputs[0].width, c.pj.doc.pcs[0].outputs[0].height]).toEqual([1280, 720])
  await expect(node(page, 'pc_hd')).toContainText('1280×720')
  // the PC Details output preview keeps the output aspect
  const t = (await d.getByTestId('pc-output-o_hd_1').getByTestId('live-thumb').boundingBox())!
  expect(t.width / t.height).toBeCloseTo(16 / 9, 1)
})

test('7 · drag on empty graph space box-selects nodes (Shift adds); moving them saves every position', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  await page.getByTestId('mapping-auto-layout').click()
  const a = await settledBox(node(page, 'r_1'))
  const g = await settledBox(node(page, 'g_stena'))
  const left = Math.min(a.x, g.x) - 15, top = a.y - 15
  await page.mouse.move(left, top)
  await page.mouse.down()
  await page.mouse.move(left + 100, top + 100, { steps: 4 })
  await page.mouse.move(Math.max(a.x + a.width, g.x + g.width) + 15, a.y + a.height + 10, { steps: 6 })
  await page.mouse.up()
  await poll(page, (c) => c.rt.selection.map((s) => s.id)).toEqual(['r_1'])
  // Shift + box adds Stěna
  await page.keyboard.down('Shift')
  await page.mouse.move(g.x - 15, g.y - 10)
  await page.mouse.down()
  await page.mouse.move(g.x + g.width + 15, g.y + g.height + 10, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await poll(page, (c) => c.rt.selection.map((s) => s.id).sort()).toEqual(['g_stena', 'r_1'])

  // drag one of them: both move, one undo step
  const before = await state(page, (c) => ({ ...c.pj.doc.graph.positions }))
  const h = (await node(page, 'r_1').locator('.text-lg').first().boundingBox())!
  await page.mouse.move(h.x + 5, h.y + 5)
  await page.mouse.down()
  await page.mouse.move(h.x + 60, h.y + 45, { steps: 8 })
  await page.mouse.up()
  const after = await state(page, (c) => ({ ...c.pj.doc.graph.positions }))
  const dx = after['region:r_1'].x - before['region:r_1'].x
  expect(Math.abs(dx)).toBeGreaterThan(20)
  expect(after['group:g_stena'].x - before['group:g_stena'].x).toBe(dx)
  expect(await state(page, (c) => c.pj.undoLabel)).toBe('Move 2 nodes')

  // middle-drag pans (does not select)
  const pane = page.locator('.vue-flow__transformationpane')
  const t0 = await pane.getAttribute('style')
  await page.mouse.move(left, top)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(left + 120, top + 60, { steps: 6 })
  await page.mouse.up({ button: 'middle' })
  expect(await pane.getAttribute('style')).not.toBe(t0)
})

test('8 · grouping from Regions & Feeds keeps regions in place (group adopts their orientation)', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'setup')
  await page.getByTestId('region-row-r_1').click()
  await page.getByTestId('regions-group-selected').click()
  await poll(page, (c) => c.pj.doc.regions.find((r) => r.id === 'r_1')!.groupId).not.toBeNull()
  const g = await state(page, (c) => { const r = c.pj.doc.regions.find((x) => x.id === 'r_1')!; return { g: c.pj.doc.groups.find((x) => x.id === r.groupId)!.pose, r: r.pose } })
  expect(g.g.rot.y).toBeCloseTo(Math.PI / 2) // world rotation lives on the group now
  expect(g.r.rot.y).toBeCloseTo(0)
  expect([g.g.pos.x, g.g.pos.y, g.g.pos.z]).toEqual([-4.5, 1.6, 2.5])
})

test('9 · 10 · Add PC / Add display from the list footers; Delete in the footers', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  const pcs = page.getByTestId('pcs-pane')
  await expect(pcs.getByTestId('pcs-delete')).toBeDisabled()
  await pcs.getByTestId('folder-f_exhibition').click()
  await pcs.getByTestId('pcs-add').click()
  const id = await state(page, (c) => c.pj.doc.pcs.at(-1)!.id)
  expect(await state(page, (c, i) => { const p = c.pj.doc.pcs.find((x) => x.id === i)!; return [p.name, p.folderId, p.outputs.map((o) => `${o.name} ${o.width}×${o.height}@${o.hz}`), c.rt.pcs[i]?.status] }, id))
    .toEqual(['New PC', 'f_exhibition', ['HDMI 1 1920×1080@60'], 'online'])
  const input = pcs.getByTestId('rename-input')
  await expect(input).toBeFocused()
  await input.fill('Kiosk PC')
  await input.press('Enter')
  await poll(page, (c, i) => c.pj.doc.pcs.find((x) => x.id === i)!.name, 10_000, id).toBe('Kiosk PC')
  await expect(pcs.getByTestId(`pc-row-${id}`)).toContainText('Online')
  // footer Delete removes the selection
  await pcs.getByTestId(`pc-row-${id}`).click()
  await pcs.getByTestId('pcs-delete').click()
  await poll(page, (c, i) => c.pj.doc.pcs.some((x) => x.id === i), 10_000, id).toBe(false)
  expect(await state(page, (c) => !!c.run)).toBe(true)

  await switchWorkspace(page, 'setup')
  const disp = page.getByTestId('displays-pane')
  await disp.getByTestId('folder-f_lobby').click()
  const n = await state(page, (c) => c.pj.doc.displays.length)
  await disp.getByTestId('displays-add').click()
  await poll(page, (c) => c.pj.doc.displays.length).toBe(n + 1)
  await poll(page, (c) => c.pj.doc.displays.at(-1)!.folderId).toBe('f_lobby')
  await expect(disp.getByTestId('displays-delete')).toBeEnabled()
  await expect(disp.getByTestId('displays-new-folder')).toBeVisible()

  // Regions & Feeds footer: Delete selected
  await page.getByTestId('region-row-r_tv').click()
  await page.getByTestId('regions-delete').click()
  await poll(page, (c) => c.pj.doc.regions.some((r) => r.id === 'r_tv')).toBe(false)
})

test('11 · 12 · Shift-click selects the range; Ctrl+A selects everything in the focused list / graph', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'mapping')
  const pcs = page.getByTestId('pcs-pane')
  await pcs.getByTestId('pc-row-pc_hd').click()
  await pcs.getByTestId('pc-row-pc_imp').click({ modifiers: ['Shift'] })
  await poll(page, (c) => c.rt.selection.map((s) => s.id)).toEqual(['pc_hd', 'pc_hd2', 'pc_led', 'pc_imp'])
  await page.keyboard.press('Control+a')
  await poll(page, (c) => c.rt.selection.length).toBe(6)

  await page.getByTestId('mapping-pane').click({ position: { x: 30, y: 400 } })
  await page.keyboard.press('Control+a')
  const nodes = await page.getByTestId('mapping-pane').locator('.vue-flow__node').count()
  await poll(page, (c) => c.rt.selection.length).toBe(nodes)

  await switchWorkspace(page, 'setup')
  await page.getByTestId('region-row-r_left').click()
  await page.getByTestId('region-row-r_right').click({ modifiers: ['Shift'] })
  await poll(page, (c) => c.rt.selection.map((s) => s.id)).toEqual(['r_left', 'r_center', 'r_right'])
  await page.keyboard.press('Control+a')
  await poll(page, (c) => c.rt.selection.length).toBe(6) // Stěna + its 3 members + Region 1 + TV
})

/** drop a timeline layer (header drag payload) on an element */
async function dropLayer(page: Page, target: Locator, layerId: string, parentId?: string) {
  const dt = await page.evaluateHandle(([id, tl]) => {
    const d = new DataTransfer()
    d.setData('application/x-coop', JSON.stringify({ type: 'entities', refs: [{ kind: 'layer', id, ...(tl ? { parentId: tl } : {}) }] }))
    return d
  }, [layerId, parentId] as const)
  await target.dispatchEvent('dragover', { dataTransfer: dt })
  await target.dispatchEvent('drop', { dataTransfer: dt })
}

test('13 · dropping a timeline layer on a region row or a Mapping node routes the layer there', async ({ page }) => {
  await boot(page)
  await switchWorkspace(page, 'setup')
  await dropLayer(page, page.getByTestId('region-row-r_tv'), 'l3') // no parentId: owning timeline is looked up
  await poll(page, (c) => c.pj.doc.timelines[0].layers.find((l) => l.id === 'l3')!.target).toEqual({ kind: 'region', id: 'r_tv' })
  await dropLayer(page, page.getByTestId('mapping-pane').locator('[data-ref="region:r_1"]').first(), 'l2', 'tl_main')
  await poll(page, (c) => c.pj.doc.timelines[0].layers.find((l) => l.id === 'l2')!.target).toEqual({ kind: 'region', id: 'r_1' })
  await dropLayer(page, page.getByTestId('group-row-g_stena'), 'l4')
  await poll(page, (c) => c.pj.doc.timelines[0].layers.find((l) => l.id === 'l4')!.target).toEqual({ kind: 'group', id: 'g_stena' })
})
