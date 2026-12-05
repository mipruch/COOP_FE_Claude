// A region's output as a clip (Watchout-style virtual display): Region 1 (Full HD, made of two layers of Main Show)
// is dragged onto a new layer, that layer is routed to the Stěna wall, and the wall then shows Region 1's picture.
// A layer that feeds Region 1 itself refuses it (feedback loop); the region's context menu does the same as the drag.
import { expect, test, type Page } from '@playwright/test'
import { boot, contextMenu, poll, showTab, state, toast } from './helpers'

const regionClips = (page: Page) => state(page, (c) => c.pj.doc.timelines[0].clips.filter((x) => x.source.kind === 'region')
  .map((x) => ({ id: x.id, layerId: x.layerId, source: x.source.id })))

async function pause(page: Page) {
  await page.getByTestId('timeline-play').click()
  await poll(page, (c) => c.rt.play['timeline:tl_main'].playing).toBe(false)
}
/** drag a Regions & Feeds row onto layer row `row` of the open timeline, at x px into the tracks */
async function dropRegion(page: Page, regionId: string, row: number) {
  const tracks = page.locator('[data-clip]').first().locator('xpath=..')
  await page.getByTestId(`region-row-${regionId}`).dragTo(tracks, { targetPosition: { x: 1200, y: row * 64 + 32 } })
}

test('a region dropped on a layer becomes a live-output clip that a wall can show', async ({ page }) => {
  await boot(page, { fast: false })
  await pause(page)
  await showTab(page, 'regions')
  const layers = await state(page, (c) => c.pj.doc.timelines[0].layers.length)

  // DROP below the last layer → a new layer with a Region 1 clip
  await dropRegion(page, 'r_1', layers)
  await poll(page, (c) => c.pj.doc.timelines[0].layers.length).toBe(layers + 1)
  const [clip] = await regionClips(page)
  expect(clip.source).toBe('r_1')
  const el = page.getByTestId(`clip-${clip.id}`)
  await expect(el).toContainText('Region 1')
  await expect(el).toContainText('LIVE OUTPUT')
  await expect(el).toHaveAttribute('data-look', 'region')
  await expect(page.getByTestId('clip-live-note')).toContainText('Region 1') // Details › Clip

  // ROUTE the new layer to the Stěna wall: every wall region now shows Region 1's media, and the wall's PCs get its files
  await contextMenu(page, page.getByTestId(`layer-${clip.layerId}`), 'Set target', 'Stěna')
  await poll(page, (c, id) => c.pj.doc.timelines[0].layers.find((l) => l.id === id)?.target?.id, 10_000, clip.layerId).toBe('g_stena')
  await poll(page, (c) => c.signal().assetPCs.a_finale?.includes('pc_hd') ?? false).toBe(true)
  await poll(page, (c) => c.signal().regions.r_center.feeds.length).toBe(1)

  // LOOP: Region 1 on a layer that feeds Region 1 is refused
  await dropRegion(page, 'r_1', 2)
  await expect(toast(page, "Can't show Region 1 here")).toBeVisible()
  expect((await regionClips(page)).length).toBe(1)

  // CONTEXT MENU: "Add output to Main Show" adds TV's output on a new top layer
  await contextMenu(page, page.getByTestId('region-row-r_tv'), 'Add output to Main Show')
  await poll(page, (c) => c.pj.doc.timelines[0].clips.filter((x) => x.source.kind === 'region' && x.source.id === 'r_tv').length).toBe(1)
  await poll(page, (c) => c.pj.doc.timelines[0].layers[0].name).toBe('TV output')
})
