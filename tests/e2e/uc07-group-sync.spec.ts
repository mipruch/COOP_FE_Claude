// UC7 · Synchronní přehrávání na skupině: one source routed to the group "Stěna" makes all member
// regions LIVE with the same content (resolveSignal), shown in Regions & Feeds and in Mapping.
import { expect, test, type Page } from '@playwright/test'
import { boot, canvasPick, canvasPoint, choose, poll, showTab, switchWorkspace } from './helpers'

const MEMBERS = ['r_left', 'r_center', 'r_right']
/** per member region: LIVE? and what feeds it ("<via>:<source id>") */
const members = (page: Page) => poll(page, (c) => ['r_left', 'r_center', 'r_right'].map((r) => {
  const s = c.signal().regions[r]
  return `${s.live ? 'LIVE' : 'off'}|${s.feeds.map((f) => `${f.via}:${f.via === 'layer' ? f.timelineId : f.source.id}`).join(',')}`
}))

async function expectBadges(page: Page, live: boolean) {
  await switchWorkspace(page, 'setup')
  const rows = page.getByTestId('regions-pane')
  await expect(rows.getByTestId('group-row-g_stena').getByText('LIVE')).toHaveCount(live ? 1 : 0)
  for (const r of MEMBERS) await expect(rows.getByTestId(`region-row-${r}`).getByText('LIVE')).toHaveCount(live ? 1 : 0)
  for (const r of MEMBERS) await expect(page.getByTestId('mapping-pane').getByTestId(`node-member-${r}`).locator('[title="LIVE"]')).toHaveCount(live ? 1 : 0)
}

test('a playlist on the group plays on every member region; removing it stops all of them', async ({ page }) => {
  await boot(page)
  // seed: Main Show layers 1 + 2 are routed to Stěna → all three members LIVE from the timeline
  await members(page).toEqual(MEMBERS.map(() => 'LIVE|layer:tl_main'))
  await expectBadges(page, true)

  // take the timeline off the group (both layers) → nothing on the wall
  await switchWorkspace(page, 'timeline')
  await choose(page, 'layer-target-l1', 'No target')
  await choose(page, 'layer-target-l2', 'No target')
  await members(page).toEqual(MEMBERS.map(() => 'off|'))
  await expectBadges(page, false)

  // UC7: the Lobby Loop playlist targets the group → the same feed on all three members
  await switchWorkspace(page, 'timeline')
  await showTab(page, 'timelines')
  await page.getByTestId('playlist-row-pl_lobby').dblclick()
  await choose(page, 'playlist-target', 'Stěna (3 regions)')
  await members(page).toEqual(MEMBERS.map(() => 'LIVE|feed:pl_lobby'))
  await expect(page.getByTestId('playlist-plays-on')).toContainText('Stěna · LIVE')
  await poll(page, (c) => c.signal().regions.r_tv.hasContent).toBe(false) // moved off the TV: one place at a time
  await expectBadges(page, true)
  await expect(page.getByTestId('regions-pane').getByTestId('region-row-r_center')).toContainText('via Stěna')
  await expect(page.getByTestId('mapping-pane').locator('[data-ref="group:g_stena"]').getByText('LIVE')).toBeVisible()
})

test('a layer routed to the group in Preview goes LIVE on all members only after Take to Live', async ({ page }) => {
  await boot(page)
  await choose(page, 'layer-target-l1', 'No target')
  await choose(page, 'layer-target-l2', 'No target')
  await members(page).toEqual(MEMBERS.map(() => 'off|'))

  await page.getByTestId('mode-preview').click()
  await choose(page, 'layer-target-l3', 'Stěna')
  await poll(page, (c) => c.pj.doc.timelines[0].layers[2].target).toEqual({ kind: 'group', id: 'g_stena' })
  await members(page).toEqual(MEMBERS.map(() => 'off|')) // the outputs still show the live document
  await expect(page.getByTestId('pending-count')).toHaveText('1 pending change')

  await page.getByTestId('take-live').click()
  await members(page).toEqual(MEMBERS.map(() => 'LIVE|layer:tl_main'))
  await expectBadges(page, true)
})

test('one member PC going offline drops only its region; the others stay LIVE', async ({ page }) => {
  await boot(page)
  await members(page).toEqual(MEMBERS.map(() => 'LIVE|layer:tl_main'))
  // Region Right is on COOP HD 2
  await page.evaluate(() => window.__coop.run('debug.pcOffline', { kind: 'pc', id: 'pc_hd2' }))
  await members(page).toEqual(['LIVE|layer:tl_main', 'LIVE|layer:tl_main', 'off|layer:tl_main'])
  await poll(page, (c) => c.signal().regions.r_right.warnings).toContain('COOP HD 2 is offline')
  await switchWorkspace(page, 'setup')
  await expect(page.getByTestId('regions-pane').getByTestId('region-row-r_right').getByText('LIVE')).toHaveCount(0)
  await expect(page.getByTestId('regions-pane').getByTestId('group-row-g_stena').getByText('LIVE')).toHaveCount(1) // the group is still partly live
})

test('Canvas: the group spans its members – one label LIVE for Stěna, every member LIVE, partial loss is flagged', async ({ page }) => {
  await boot(page)
  await canvasPoint(page, { kind: 'group', id: 'g_stena' })
  const label = (id: string) => page.getByTestId(`canvas-label-${id}`)
  await expect(label('g_stena')).toContainText('Stěna')
  await expect(label('g_stena').getByTestId('canvas-live-pill')).toBeVisible()

  // the group is one surface across the three members, left → right, edge to edge
  const pts = []
  for (const id of MEMBERS) pts.push(await canvasPoint(page, { kind: 'region', id }))
  const g = await canvasPoint(page, { kind: 'group', id: 'g_stena' })
  expect(pts[0].x).toBeLessThan(pts[1].x)
  expect(pts[1].x).toBeLessThan(pts[2].x)
  expect(Math.abs(pts[1].x - g.x)).toBeLessThan(2) // the centre member sits in the group's middle
  expect(Math.abs((pts[1].x - pts[0].x) - (pts[2].x - pts[1].x))).toBeLessThan(2) // equal widths, no gaps
  for (const p of pts) expect(await canvasPick(page, p)).toMatchObject({ kind: 'region' })

  // in Regions mode the member labels are shown, each LIVE with the same timeline content
  await page.getByTestId('canvas-mode-regions').click()
  for (const id of MEMBERS) await expect(label(id).getByTestId('canvas-live-pill')).toBeVisible()
  await members(page).toEqual(MEMBERS.map(() => 'LIVE|layer:tl_main'))

  // one member's PC goes offline → the group label reports the partial loss
  await page.evaluate(() => window.__coop.run('debug.pcOffline', { kind: 'pc', id: 'pc_hd2' }))
  await expect(label('g_stena')).toContainText('1 of 3 not live')
  await expect(label('r_right').getByTestId('canvas-live-pill')).toHaveCount(0)
  await expect(label('r_left').getByTestId('canvas-live-pill')).toBeVisible()
})
