// UC8 · Organizace zařízení: PC folders with problem badges, drag a PC into a folder, new folder with
// inline rename, multi-select + bulk "Move to folder…", filter chips; each change one undo step.
import { expect, test, type Page } from '@playwright/test'
import { boot, poll, showTab } from './helpers'

const folderOf = (page: Page, pc: string) => poll(page, (c, id) => c.pj.doc.pcs.find((p) => p.id === id)!.folderId, 10_000, pc)

async function openPCs(page: Page) {
  await boot(page)
  await showTab(page, 'pcs')
  return page.getByTestId('pcs-pane')
}

test('folders show how many PCs they hold and which have problems', async ({ page }) => {
  const pane = await openPCs(page)
  await expect(pane.getByTestId('folder-f_stage')).toContainText('3 PCs')
  await expect(pane.getByTestId('folder-f_stage').getByTestId('folder-alert')).toHaveText('1 offline') // LED-CTRL
  await expect(pane.getByTestId('folder-f_exhibition').getByTestId('folder-alert')).toHaveText('1 warning') // IMPERATOR overheating
  await expect(pane.getByTestId('folder-f_backup').getByTestId('folder-alert')).toHaveText('1 offline') // collapsed, still flagged
  await expect(pane.getByTestId('pc-row-pc_bak')).toHaveCount(0)

  // filter chips narrow the list and open the folders that have hits
  await pane.getByTestId('pc-filter-offline').click()
  await expect(pane.locator('[data-testid^="pc-row-"]')).toHaveCount(2)
  await expect(pane.getByTestId('pc-row-pc_led')).toBeVisible()
  await expect(pane.getByTestId('pc-row-pc_bak')).toBeVisible()
  await expect(pane.getByTestId('folder-f_exhibition')).toHaveCount(0)
  await pane.getByTestId('pc-filter-all').click()
  await expect(pane.locator('[data-testid^="pc-row-"]')).toHaveCount(5)
})

test('drag a PC onto a folder; undo puts it back', async ({ page }) => {
  const pane = await openPCs(page)
  await expect(pane.getByTestId('pc-row-pc_srv')).toBeVisible() // MEDIA-SRV-01 is not in a folder
  await pane.getByTestId('pc-row-pc_srv').dragTo(pane.getByTestId('folder-f_stage'))
  await folderOf(page, 'pc_srv').toBe('f_stage')
  await expect(pane.getByTestId('folder-f_stage')).toContainText('4 PCs')
  await page.keyboard.press('Control+z')
  await folderOf(page, 'pc_srv').toBeNull()
  await expect(pane.getByTestId('folder-f_stage')).toContainText('3 PCs')
})

test('new folder with inline name, then bulk-move two PCs into it', async ({ page }) => {
  const pane = await openPCs(page)
  await pane.getByTestId('pcs-new-folder').click()
  const input = pane.getByTestId('rename-input')
  await expect(input).toBeFocused()
  await input.fill('Rack B')
  await input.press('Enter')
  await poll(page, (c) => c.pj.doc.folders.filter((f) => f.scope === 'pcs').map((f) => f.name)).toContain('Rack B')
  const fid = await page.evaluate(() => window.__coop.pj.doc.folders.find((f) => f.name === 'Rack B')!.id)
  await expect(pane.getByTestId(`folder-${fid}`)).toContainText('0 PCs')

  // multi-select: click + Shift-click → bulk bar
  await pane.getByTestId('pc-row-pc_hd').click()
  await pane.getByTestId('pc-row-pc_hd2').click({ modifiers: ['Shift'] })
  await expect(pane.getByTestId('bulk-bar')).toContainText('2 PCs selected')
  await pane.getByTestId('bulk-move').click()
  const dlg = page.getByTestId('move-to-folder')
  await expect(dlg).toContainText('Move 2 PCs to…')
  await dlg.getByTestId(`dialog-${fid}`).click()
  await folderOf(page, 'pc_hd').toBe(fid)
  await folderOf(page, 'pc_hd2').toBe(fid)
  await expect(pane.getByTestId(`folder-${fid}`)).toContainText('2 PCs')
  await expect(pane.getByTestId('folder-f_stage')).toContainText('1 PC')
  await expect(pane.getByTestId('folder-f_stage').getByTestId('folder-alert')).toHaveText('1 offline')
  await expect(pane.getByTestId(`folder-${fid}`).getByTestId('folder-alert')).toHaveCount(0) // both online

  // one undo step for the bulk move
  await page.keyboard.press('Control+z')
  await folderOf(page, 'pc_hd').toBe('f_stage')
  await folderOf(page, 'pc_hd2').toBe('f_stage')
})

test('bulk move to "New folder…" and back to the top level', async ({ page }) => {
  const pane = await openPCs(page)
  await pane.getByTestId('pc-row-pc_hd').click()
  await pane.getByTestId('pc-row-pc_imp').click({ modifiers: ['Control'] })
  await pane.getByTestId('bulk-move').click()
  await page.getByTestId('move-to-folder').getByTestId('dialog-__new').click()
  await expect(pane.getByTestId('rename-input')).toBeFocused()
  await page.keyboard.type('Touring')
  await page.keyboard.press('Enter')
  const fid = await page.evaluate(() => window.__coop.pj.doc.folders.find((f) => f.name === 'Touring')!.id)
  await folderOf(page, 'pc_hd').toBe(fid)
  await folderOf(page, 'pc_imp').toBe(fid)
  await expect(pane.getByTestId(`folder-${fid}`).getByTestId('folder-alert')).toHaveText('1 warning')

  await pane.getByTestId('pc-row-pc_imp').click()
  await pane.getByTestId('pc-row-pc_hd').click({ modifiers: ['Shift'] })
  await pane.getByTestId('bulk-move').click()
  await page.getByTestId('move-to-folder').getByTestId('dialog-__root').click()
  await folderOf(page, 'pc_imp').toBeNull()
  await folderOf(page, 'pc_hd').toBeNull()
})
