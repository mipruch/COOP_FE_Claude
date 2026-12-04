// UC9 · Řešení výpadku: a PC drops out during the show (moderator panel), the UI reports it everywhere
// (toolbar, folder badge, regions lose LIVE, files missing), the assistant diagnoses it and offers a
// Restart chip, and the restart brings everything back.
import { expect, test, type Page } from '@playwright/test'
import { boot, poll, showTab, toast } from './helpers'

const live = (page: Page) => poll(page, (c) => ['r_left', 'r_center', 'r_right', 'r_1'].filter((r) => c.signal().regions[r].live))

async function takeOffline(page: Page, pc: string) {
  await page.keyboard.press('Control+Shift+D') // moderator panel (usability-test facilitator)
  const mod = page.getByTestId('moderator')
  await expect(mod).toBeVisible()
  await mod.getByTestId(`moderator-pc-${pc}`).getByTitle('Take offline').click()
  return mod
}

test('COOP HD 2 drops out: toolbar, folder badge, LIVE regions, missing files, PC details', async ({ page }) => {
  await boot(page, { fast: false }) // real time: Scene_02_Forest is still copying to COOP HD 2 when it drops out
  await expect(page.getByTestId('pc-status')).toHaveText('3 / 6 PCs online')
  await live(page).toEqual(['r_left', 'r_center', 'r_right', 'r_1'])

  const mod = await takeOffline(page, 'pc_hd2')
  await expect(toast(page, 'COOP HD 2 went offline')).toBeVisible()
  await expect(page.getByTestId('pc-status')).toHaveText('2 / 6 PCs online')
  // its outputs feed Region Right (in Stěna) and Region 1 → those go dark, the rest stays LIVE
  await live(page).toEqual(['r_left', 'r_center'])
  await poll(page, (c) => c.signal().regions.r_1.warnings).toContain('COOP HD 2 is offline')

  // a copy to the PC fails while it is away → "Missing on 1 PC" in the library
  await mod.getByLabel('Asset').selectOption({ label: 'Finale_Loop.mov' })
  await mod.getByLabel('PC').selectOption({ label: 'COOP HD 2' })
  await mod.getByTestId('moderator-fail').click()
  await expect(page.getByTestId('asset-row-a_finale').getByTestId('sync-badge')).toHaveText('Missing on 1 PC')
  // Scene_02_Forest was still copying to COOP HD 2: it waits for the PC instead of failing
  await poll(page, (c) => c.rt.distribution.a_forest.pc_hd2).toMatchObject({ pendingWhenOnline: true })
  await page.keyboard.press('Control+Shift+D') // close the moderator panel
  await page.getByTestId('asset-row-a_forest').click()
  await expect(page.getByTestId('asset-dist-pc_hd2')).toContainText('copies when back')
  await expect(page.getByTestId('asset-redistribute')).toHaveText('Redistribute when online')

  // PCs pane: the Stage folder flags two offline PCs; Details explain the outage
  await showTab(page, 'pcs')
  const pcs = page.getByTestId('pcs-pane')
  await expect(pcs.getByTestId('folder-f_stage').getByTestId('folder-alert')).toHaveText('2 offline')
  await pcs.getByTestId('pc-row-pc_hd2').click()
  await expect(page.getByTestId('pc-offline-banner')).toBeVisible()
  await expect(page.getByTestId('pc-details-status')).toHaveText(/Offline/)
})

test('assistant diagnosis offers Restart; restarting brings the PC, its regions and its copies back', async ({ page }) => {
  await boot(page)
  await takeOffline(page, 'pc_hd2')
  await page.keyboard.press('Control+Shift+D')
  await live(page).toEqual(['r_left', 'r_center'])

  // ask the assistant (Ctrl+J) why
  await page.keyboard.press('Control+j')
  const pane = page.getByTestId('assistant-pane')
  await expect(pane).toBeVisible()
  await pane.getByTestId('assistant-input').fill('Why is COOP HD 2 offline?')
  await pane.getByTestId('assistant-send').click()
  await expect(pane.getByTestId('assistant-thinking')).toBeVisible()
  const reply = pane.locator('[data-testid="assistant-message"][data-role="assistant"]').last()
  await expect(reply).toContainText('COOP HD 2 is offline', { timeout: 15_000 })
  await expect(reply).toContainText('10.54.18.202')
  const restart = reply.locator('[data-testid="assistant-action"][data-command="pc.restart"]')
  await expect(restart).toBeVisible()
  await expect(restart).toContainText('Restart')

  // the chip runs the restart: offline → booting → online (simulated time, 10× fast)
  await restart.click()
  await expect(toast(page, 'Restarting COOP HD 2…')).toBeVisible()
  await poll(page, (c) => c.rt.pcs.pc_hd2.status, 15_000).toBe('online')
  await expect(page.getByTestId('pc-status')).toHaveText('3 / 6 PCs online')
  await live(page).toEqual(['r_left', 'r_center', 'r_right', 'r_1'])
  // the waiting copy resumed
  await poll(page, (c) => c.rt.distribution.a_forest.pc_hd2.pendingWhenOnline ?? false).toBe(false)
})

test('restart from PC Details passes through "Restarting" and honours the simulation speed', async ({ page }) => {
  await boot(page, { fast: false })
  await page.evaluate(() => { window.__coop.rt.timeScale = 4 }) // 8 s sequence → 2 s
  await showTab(page, 'pcs')
  await page.getByTestId('pcs-pane').getByTestId('pc-row-pc_srv').click()
  await page.getByTestId('pc-restart').click()
  await poll(page, (c) => c.rt.pcs.pc_srv.status).toBe('booting')
  await expect(page.getByTestId('pc-offline-banner')).toBeVisible()
  await expect(page.getByTestId('pc-restart')).toBeDisabled()
  await poll(page, (c) => c.rt.pcs.pc_srv.status, 5_000).toBe('online') // well before the 8 s wall-clock sequence
  await expect(page.getByTestId('pc-offline-banner')).toHaveCount(0)
})

test('moderator scenario UC9 and the palette suggestion for the offline PC', async ({ page }) => {
  await boot(page)
  await page.keyboard.press('Control+Shift+D')
  await page.getByTestId('moderator-scenario-uc9').click()
  await page.keyboard.press('Control+Shift+D')
  await expect(page.getByTestId('asset-row-a_applause').getByTestId('sync-badge')).toHaveText('Missing on 1 PC')
  // the palette suggests looking at the offline PC and redistributing the missing file
  await page.keyboard.press('Control+k')
  await expect(page.getByTestId('palette-item-pc:pc_led')).toContainText('Show LED-CTRL (offline)')
  await expect(page.getByTestId('palette-item-redistribute:a_applause')).toContainText('Redistribute Applause.wav')
  await page.getByTestId('palette-item-pc:pc_led').click()
  await poll(page, (c) => c.rt.primary).toEqual({ kind: 'pc', id: 'pc_led' })
})
