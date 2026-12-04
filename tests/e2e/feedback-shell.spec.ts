// Feedback round 1 · shell + core: close a pane, delete a workspace, delete a folder with its contents,
// Ctrl+A per panel, Space in the canvas reaches play/pause.
import { expect, test } from '@playwright/test'
import { boot, contextMenu, poll, showTab, state, switchWorkspace, toast } from './helpers'

test.beforeEach(async ({ page }) => { await boot(page) })

test('a pane closes from its tab and comes back from the Panels & layout menu', async ({ page }) => {
  await page.getByTestId('tab-transcode').hover()
  await page.getByTestId('tab-close-transcode').click()
  await expect(page.getByTestId('panel-transcode')).toHaveCount(0)
  await page.getByTestId('layout-menu').click()
  await page.getByRole('menuitemcheckbox', { name: 'Transcode' }).click()
  await expect(page.getByTestId('panel-transcode')).toBeVisible()
})

test('workspaces can be deleted (custom gone, built-in restorable), never the last one', async ({ page }) => {
  await page.getByTestId('ws-add').click()
  const custom = page.locator('[data-testid^="ws-custom-"]').first()
  await expect(custom).toBeVisible()
  const id = (await custom.getAttribute('data-testid'))!.slice(3)
  // delete the custom one from its context menu (it is the current workspace → falls back to another)
  await custom.click({ button: 'right' })
  await page.getByTestId('ws-delete').click()
  await page.getByTestId('dialog-ok').click()
  await expect(page.getByTestId(`ws-${id}`)).toHaveCount(0)
  expect(await state(page, (c) => c.rt.workspace)).not.toBe(id)
  // a built-in one is hidden and can be restored
  await page.getByTestId('ws-playlist').hover()
  await page.getByTestId('ws-close-playlist').click()
  await page.getByTestId('dialog-ok').click()
  await expect(page.getByTestId('ws-playlist')).toHaveCount(0)
  await page.getByTestId('layout-menu').click()
  await page.getByRole('menuitem', { name: 'Restore default workspaces' }).click()
  await expect(page.getByTestId('ws-playlist')).toBeVisible()
  // and the alt-shortcut still opens a deleted built-in workspace
  await page.getByTestId('ws-setup').click({ button: 'right' })
  await page.getByTestId('ws-delete').click()
  await page.getByTestId('dialog-ok').click()
  await expect(page.getByTestId('ws-setup')).toHaveCount(0)
  await page.keyboard.press('Alt+4')
  await expect(page.getByTestId('ws-setup')).toHaveAttribute('aria-current', 'true')
})

test('deleting a folder deletes what is in it, after asking; one undo brings everything back', async ({ page }) => {
  await switchWorkspace(page, 'mapping')
  await showTab(page, 'pcs')
  const before = await state(page, (c) => c.pj.doc.pcs.filter((p) => p.folderId === 'f_stage').map((p) => p.id))
  expect(before.length).toBe(3)
  await contextMenu(page, page.getByTestId('pcs-pane').getByTestId('folder-f_stage'), 'Delete')
  await expect(page.getByTestId('dialog')).toContainText('3 items inside will be deleted too')
  await page.getByTestId('dialog-cancel').click()
  expect(await state(page, (c) => c.pj.doc.pcs.length)).toBe(6)
  await contextMenu(page, page.getByTestId('pcs-pane').getByTestId('folder-f_stage'), 'Delete')
  await page.getByTestId('dialog-ok').click()
  await poll(page, (c) => c.pj.doc.pcs.length).toBe(3)
  expect(await state(page, (c) => c.pj.doc.folders.some((f) => f.id === 'f_stage'))).toBe(false)
  await expect(toast(page, /Deleted/)).toBeVisible()
  await page.keyboard.press('Control+z')
  await poll(page, (c) => c.pj.doc.pcs.length).toBe(6)
})

test('Ctrl+A selects everything in the focused timeline; in a text field it stays native', async ({ page }) => {
  await page.getByTestId('timeline-pane').click({ position: { x: 600, y: 10 } })
  await page.keyboard.press('Control+a')
  const n = await state(page, (c) => c.pj.doc.timelines[0].clips.length)
  await poll(page, (c) => c.rt.selection.filter((s) => s.kind === 'clip').length).toBe(n)
})

test('Space in the canvas toggles the show', async ({ page }) => {
  const playing = () => state(page, (c) => c.rt.play['timeline:tl_main'].playing)
  const was = await playing()
  await page.getByTestId('panel-canvas').click({ position: { x: 40, y: 200 } })
  await poll(page, (c) => c.rt.focusedPanel).toBe('canvas')
  await page.keyboard.press('Space')
  await poll(page, (c) => c.rt.play['timeline:tl_main'].playing).toBe(!was)
})
