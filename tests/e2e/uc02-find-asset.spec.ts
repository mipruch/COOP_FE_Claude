// UC2 · Vyhledání a výběr obsahu: search and type filter in the Asset Browser, folders, the command
// palette "Jump to", and the asset's Details (metadata, versions, distribution, "Used in").
import { expect, test } from '@playwright/test'
import { boot, poll } from './helpers'

const rows = (page: import('@playwright/test').Page) => page.getByTestId('assets-pane').locator('[data-testid^="asset-row-"]')

test('search narrows the library, opens folders and explains an empty result', async ({ page }) => {
  await boot(page)
  const pane = page.getByTestId('assets-pane')
  // Stills is collapsed in the seed: its image is not listed until searched for
  await expect(page.getByTestId('asset-row-a_logostill')).toHaveCount(0)
  await expect(rows(page)).toHaveCount(8)

  const search = page.getByTestId('asset-search').locator('input')
  await search.fill('logo')
  await expect(rows(page)).toHaveCount(2)
  await expect(page.getByTestId('asset-row-a_logo')).toBeVisible()
  await expect(page.getByTestId('asset-row-a_logostill')).toBeVisible() // collapsed folder opened by the search
  await expect(page.getByTestId('folder-f_audio')).toHaveCount(0) // folders without hits are hidden

  // case-insensitive, matches inside the name
  await search.fill('FOREST')
  await expect(rows(page)).toHaveCount(1)
  await expect(page.getByTestId('asset-row-a_forest')).toBeVisible()

  await search.fill('zzz-nothing')
  await expect(pane).toContainText('Nothing matches “zzz-nothing”')
  await pane.getByRole('button', { name: 'Clear search' }).click()
  await expect(search).toHaveValue('')
  await expect(rows(page)).toHaveCount(8)
})

test('type filter and folder collapse', async ({ page }) => {
  await boot(page)
  const pane = page.getByTestId('assets-pane')
  await pane.getByRole('button', { name: 'Audio', exact: true }).click()
  await expect(pane.getByRole('button', { name: 'Audio', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(2)
  await expect(page.getByTestId('asset-row-a_ambient')).toBeVisible()
  await expect(page.getByTestId('asset-row-a_applause')).toBeVisible()
  await expect(page.getByTestId('folder-f_video')).toHaveCount(0)

  await pane.getByRole('button', { name: 'Playlists', exact: true }).click()
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByTestId('playlist-row-pl_lobby')).toBeVisible()
  await expect(page.getByTestId('playlist-row-pl_preshow')).toBeVisible()

  await pane.getByRole('button', { name: 'All', exact: true }).click()
  await expect(page.getByTestId('folder-f_video')).toContainText('5 assets')
  await page.getByTestId('folder-f_video').click() // collapse
  await expect(page.getByTestId('asset-row-a_intro')).toHaveCount(0)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'folder', id: 'f_video' })
  await page.getByTestId('folder-f_video').click() // expand again
  await expect(page.getByTestId('asset-row-a_intro')).toBeVisible()
})

test('palette "Jump to" finds an asset and shows it in the library and Details', async ({ page }) => {
  await boot(page)
  await page.keyboard.press('Control+k')
  await page.getByTestId('palette-input').fill('applause')
  const item = page.getByTestId('palette-item-asset:a_applause')
  await expect(item).toBeVisible()
  // arrow keys move the highlight onto the "Jump to" hit (a suggestion may be listed first), Enter runs it
  for (let i = 0; i < 6 && (await item.getAttribute('aria-selected')) !== 'true'; i++) await page.keyboard.press('ArrowDown')
  await expect(item).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette')).toBeHidden()

  await poll(page, (c) => c.rt.selection).toEqual([{ kind: 'asset', id: 'a_applause' }])
  await expect(page.getByTestId('asset-row-a_applause')).toBeInViewport()
  const details = page.getByTestId('asset-details')
  await expect(details).toContainText('Applause.wav')
  await expect(details).toContainText('WAV · WAV')
  await expect(details).toContainText('2 ch · 48 kHz')
  // seeded fault: the file is missing on the offline LED PC – Details says why and offers a fix
  await expect(details.getByTestId('asset-dist-pc_led')).toContainText('Missing')
  await expect(details.getByTestId('asset-dist-pc_led')).toContainText('PC offline')
  await expect(details.getByTestId('asset-redistribute')).toHaveText('Redistribute when online')
})

test('Details: versions, distribution per PC and "Used in" navigation', async ({ page }) => {
  await boot(page)
  await page.getByTestId('asset-row-a_intro').click()
  const details = page.getByTestId('asset-details')
  await expect(details.getByTestId('asset-version-pill')).toHaveText('v3 · current')
  await expect(details).toContainText('Intro_Black_Hall_v3.mov')
  await expect(details).toContainText('Resolution')
  await details.getByTestId('asset-version-select').click()
  await expect(page.getByRole('option')).toHaveCount(3)
  await page.getByRole('option', { name: /^v3/ }).click() // keep the current version (Escape: see known issue below)
  await expect(details.getByTestId('asset-version-pill')).toHaveText('v3 · current')

  // one row per PC that needs the file
  const ids = await page.evaluate(() => Object.keys(window.__coop.rt.distribution.a_intro ?? {}))
  expect(ids.length).toBeGreaterThan(0)
  for (const id of ids) await expect(details.getByTestId(`asset-dist-${id}`)).toBeVisible()

  // "Used in": Main Show, Rehearsal, Lobby Loop, Pre-show → jumping selects the clip in its timeline
  for (const n of ['Main Show', 'Rehearsal', 'Lobby Loop', 'Pre-show']) await expect(details.getByRole('button', { name: new RegExp(n) })).toBeVisible()
  await details.getByRole('button', { name: /Main Show/ }).click()
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'clip', id: 'c_intro' })
  await expect(page.getByTestId('clip-c_intro')).toHaveAttribute('data-selected', 'true')
  await expect(page.getByTestId('details-clip')).toBeVisible()
})

test('Escape that closes a dropdown in Details does not also clear the selection', async ({ page }) => {
  // KNOWN ISSUE (core/shortcuts): the window-level `edit.escape` still runs after a Reka popup consumed
  // Escape, so closing any dropdown deselects and the Details panel empties. Expected to fail until fixed.
  test.fail()
  await boot(page)
  await page.getByTestId('asset-row-a_intro').click()
  await page.getByTestId('asset-version-select').click()
  await expect(page.getByRole('option')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option', { name: /^v\d · / })).toHaveCount(0)
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'asset', id: 'a_intro' })
  await expect(page.getByTestId('asset-details')).toBeVisible()
})
