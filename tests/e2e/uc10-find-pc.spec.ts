// UC10 · Vyhledání a kontrola PC: find a PC by IP / MAC / GPU, open its Details (network, system, GPU,
// warning, outputs → regions) and follow an output into Mapping.
import { expect, test, type Page } from '@playwright/test'
import { boot, poll, showTab, toast } from './helpers'

const visibleRows = (page: Page) => page.getByTestId('pcs-pane').locator('[data-testid^="pc-row-"]')

const search = (page: Page, q: string) => page.getByTestId('pcs-search').locator('input').fill(q) // the test id sits on the field's label

test('search by IP finds IMPERATOR; Details show IP, MAC, OS, GPU and the overheating warning', async ({ page }) => {
  await boot(page)
  await showTab(page, 'pcs')
  await expect(visibleRows(page)).toHaveCount(5) // BACKUP-01 sits in the collapsed Backup folder

  await search(page, '10.0.1.76')
  await expect(visibleRows(page)).toHaveCount(1)
  const row = page.getByTestId('pc-row-pc_imp')
  await expect(row).toContainText('IMPERATOR')
  await expect(row).toContainText('10.0.1.76 · 2 out')
  await expect(row.getByTestId('pc-status-text')).toHaveText('High GPU temperature')

  await row.dblclick()
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'pc', id: 'pc_imp' })
  const d = page.getByTestId('pc-details')
  await expect(d).toContainText('IMPERATOR')
  await expect(d.getByTestId('pc-details-status')).toHaveText(/Warning/i)
  await expect(d).toContainText('High GPU temperature') // the warning box explains the state
  for (const text of ['10.0.1.76', '9E:42:11:C0:7B', 'Windows 10 IoT', '2.3.8 (build 1094)', 'NVIDIA RTX 4000 Ada', '551.86']) await expect(d).toContainText(text)
  // neither output is mapped yet
  await expect(d.getByTestId('pc-output-o_imp_1')).toContainText('Not mapped')
  await expect(d.getByTestId('pc-output-o_imp_2')).toContainText('Not mapped')
})

test('search by MAC prefix, GPU model and OS; collapsed folders open; "No PCs match" clears', async ({ page }) => {
  await boot(page)
  await showTab(page, 'pcs')
  const pane = page.getByTestId('pcs-pane')

  // IMPERATOR and BACKUP-01 share a MAC prefix; the collapsed Backup folder opens while searching
  await search(page, '9e:42:11')
  await expect(visibleRows(page)).toHaveCount(2)
  await expect(pane.getByTestId('pc-row-pc_bak')).toBeVisible()
  await expect(pane.getByTestId('pc-row-pc_imp')).toBeVisible()

  await search(page, 'RTX A5000')
  await expect(visibleRows(page)).toHaveCount(2)
  await expect(pane.getByTestId('pc-row-pc_hd')).toBeVisible()
  await expect(pane.getByTestId('pc-row-pc_hd2')).toBeVisible()
  await expect(pane.getByTestId('folder-f_exhibition')).toHaveCount(0) // folders without a hit are hidden

  await search(page, 'ubuntu')
  await expect(visibleRows(page)).toHaveCount(1)
  await expect(pane.getByTestId('pc-row-pc_led')).toBeVisible()

  await search(page, '192.168.')
  await expect(visibleRows(page)).toHaveCount(0)
  await expect(pane).toContainText('No PCs match.')
  await pane.getByRole('button', { name: 'Clear filters' }).click()
  await expect(visibleRows(page)).toHaveCount(5)
})

test('keyboard: search, arrow into the list, Enter opens Details; outputs list their regions and open Mapping', async ({ page }) => {
  await boot(page)
  await showTab(page, 'pcs')
  await search(page, '.201')
  await expect(visibleRows(page)).toHaveCount(1)

  // the tree: Stage folder, then COOP HD
  await page.getByTestId('pcs-pane').getByRole('tree').focus()
  await page.keyboard.press('ArrowDown')
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'folder', id: 'f_stage' })
  await page.keyboard.press('ArrowDown')
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'pc', id: 'pc_hd' })
  await page.keyboard.press('Enter')

  const d = page.getByTestId('pc-details')
  await expect(d).toContainText('COOP HD')
  await expect(d).toContainText('10.54.18.201')
  await expect(d.getByTestId('pc-details-status')).toHaveText(/Online/i)
  await expect(d.getByTestId('pc-output-o_hd_1')).toContainText('Region Left')
  const warped = d.getByTestId('pc-output-o_hd_2')
  await expect(warped).toContainText('1920×1080 @ 60 Hz · Warped')
  await expect(warped).toContainText('Region Center')

  // an output → shown (selected) in Mapping
  await warped.click()
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'output', id: 'o_hd_2', parentId: 'pc_hd' })
  await expect(page.getByTestId('mapping-pane')).toBeVisible()
})

test('moderator scenario UC10 and the palette jump to a PC by IP', async ({ page }) => {
  await boot(page)
  // the facilitator brings everything back to healthy, then re-triggers IMPERATOR's overheating (UC10)
  await page.keyboard.press('Control+Shift+D')
  await page.getByTestId('moderator-scenario-healthy').click()
  await poll(page, (c) => c.rt.pcs.pc_imp.status).toBe('online')
  await page.getByTestId('moderator-scenario-uc10').click()
  await page.keyboard.press('Control+Shift+D')
  await poll(page, (c) => [c.rt.pcs.pc_imp.status, c.rt.pcs.pc_imp.reason]).toEqual(['warning', 'High GPU temperature'])
  await expect(toast(page, 'IMPERATOR: High GPU temperature')).toBeVisible()

  // the palette finds PCs by IP as well (the IP is the hint of the "Jump to" item)
  await page.keyboard.press('Control+k')
  await page.getByTestId('palette-input').fill('10.0.1.76')
  const item = page.getByTestId('palette-item-pc:pc_imp')
  await expect(item).toContainText('IMPERATOR')
  await expect(item).toContainText('10.0.1.76')
  await item.click()
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'pc', id: 'pc_imp' })
  await expect(page.getByTestId('pc-details')).toContainText('9E:42:11:C0:7B')
})
