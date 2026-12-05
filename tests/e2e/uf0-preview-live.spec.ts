// UF0 · Preview / Live: edits made in Preview stay off the outputs (liveDoc) until Take to Live;
// pending count, Discard, leave-Preview prompt, the LIVE pill and the Canvas Preview / Live badges.
import { expect, test } from '@playwright/test'
import { boot, canvasPoint, choose, poll, state } from './helpers'

test('Preview: pending count, outputs unchanged, Take to Live publishes', async ({ page }) => {
  await boot(page)
  await expect(page.getByTestId('mode-live')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('preview-banner')).toHaveCount(0)
  await page.getByTestId('mode-preview').click()
  await expect(page.getByTestId('mode-preview')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('pending-count')).toHaveText('0 pending changes')
  await expect(page.getByTestId('take-live')).toBeDisabled()
  await expect(page.getByTestId('discard')).toBeDisabled()

  // two edits: rename a cue-free thing (layer target) and loop the timeline
  await choose(page, 'layer-target-l3', /^TV$/)
  await page.getByTestId('timeline-loop').click()
  await expect(page.getByTestId('pending-count')).toHaveText('2 pending changes')
  expect(await state(page, (c) => [c.pj.doc.timelines[0].loop, c.pj.liveDoc.timelines[0].loop])).toEqual([true, false])
  expect(await state(page, (c) => c.signal().regions.r_tv.feeds.map((f) => f.via))).toEqual(['feed']) // outputs still on Lobby Loop

  await page.getByTestId('take-live').click()
  await expect(page.getByTestId('pending-count')).toHaveText('0 pending changes')
  expect(await state(page, (c) => c.pj.liveDoc.timelines[0].loop)).toBe(true)
  await poll(page, (c) => c.signal().regions.r_tv.feeds.map((f) => f.via)).toEqual(['layer'])
  await expect(page.getByTestId('mode-preview')).toHaveAttribute('aria-checked', 'true') // stays in Preview for the next round
})

test('Discard throws Preview edits away; leaving Preview with pending changes asks first', async ({ page }) => {
  await boot(page)
  await page.getByTestId('mode-preview').click()
  await page.getByTestId('timeline-loop').click()
  await expect(page.getByTestId('pending-count')).toHaveText('1 pending change')
  await page.getByTestId('discard').click()
  await poll(page, (c) => [c.pj.pending.length, c.pj.doc.timelines[0].loop]).toEqual([0, false])

  // switching back to Live with a pending change → Take / Discard / Cancel
  await page.getByTestId('timeline-loop').click()
  await page.getByTestId('mode-live').click()
  const dlg = page.getByTestId('dialog-leave-preview')
  await expect(dlg).toBeVisible()
  await dlg.getByTestId('dialog-cancel').click()
  await poll(page, (c) => [c.pj.mode, c.pj.pending.length]).toEqual(['preview', 1])
  await page.getByTestId('mode-live').click()
  await dlg.getByTestId('dialog-discard').click()
  await poll(page, (c) => [c.pj.mode, c.pj.doc.timelines[0].loop, c.pj.liveDoc.timelines[0].loop]).toEqual(['live', false, false])

  await page.getByTestId('mode-preview').click()
  await page.getByTestId('timeline-loop').click()
  await page.getByTestId('mode-live').click()
  await dlg.getByTestId('dialog-take').click()
  await poll(page, (c) => [c.pj.mode, c.pj.liveDoc.timelines[0].loop]).toEqual(['live', true])
})

test('Live mode publishes every edit at once; the LIVE pill shows the running show', async ({ page }) => {
  await boot(page)
  await expect(page.getByTestId('live-pill')).toContainText('Main Show')
  await page.getByTestId('timeline-loop').click()
  await poll(page, (c) => c.pj.liveDoc.timelines[0].loop).toBe(true)
  expect(await state(page, (c) => c.pj.pending.length)).toBe(0)
  // the Ctrl+Shift+P shortcut toggles the edit target
  await page.getByTestId('timeline-pane').click({ position: { x: 600, y: 10 } })
  await page.keyboard.press('Control+Shift+P')
  await poll(page, (c) => c.pj.mode).toBe('preview')
})

test('Canvas: Preview badge while changes are pending, Live output shows the live document read-only', async ({ page }) => {
  await boot(page)
  await canvasPoint(page, { kind: 'region', id: 'r_1' }) // canvas is up
  const badge = page.getByTestId('canvas-preview-badge')
  await page.getByTestId('mode-preview').click()
  await expect(badge).toHaveCount(0) // nothing pending yet

  // a region added in Preview exists in the edited document only
  await page.getByTestId('canvas-add-region').click()
  await expect(badge).toHaveText('PREVIEW · changes are not live yet')
  const rid = await state(page, (c) => c.pj.doc.regions.at(-1)!.id)
  expect(await state(page, (c, id) => c.pj.liveDoc.regions.some((r) => r.id === id), rid)).toBe(false)
  await expect(page.getByTestId(`canvas-label-${rid}`)).toBeAttached()

  // Live output: the badge flips, editing is disabled, the new region is not on the live outputs
  await page.getByTestId('canvas-live-output').click()
  await expect(page.getByTestId('canvas-live-badge')).toContainText('LIVE OUTPUT · media edits go on air')
  await expect(badge).toHaveCount(0)
  await expect(page.getByTestId('canvas-add-region')).toBeDisabled()
  await expect(page.getByTestId(`canvas-label-${rid}`)).toHaveCount(0)
  await page.getByTestId('canvas-live-output').click()

  await page.getByTestId('take-live').click()
  await expect(badge).toHaveCount(0)
  await poll(page, (c, id) => c.pj.liveDoc.regions.some((r) => r.id === id), 10_000, rid).toBe(true)
})
