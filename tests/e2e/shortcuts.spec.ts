// Keyboard shortcuts (table-driven): global commands, workspaces, undo/redo, and the focus-scoped timeline
// keys (Space, S, Delete), including the guards – scoped keys only fire in their panel, plain keys never
// fire while typing.
import { expect, test, type Page } from '@playwright/test'
import { boot, poll, state, toast } from './helpers'

const focusTimeline = (page: Page) => page.getByTestId('timeline-pane').click({ position: { x: 600, y: 10 } })
const playing = (page: Page) => poll(page, (c) => c.rt.play['timeline:tl_main'].playing)
async function pause(page: Page) {
  await page.getByTestId('timeline-play').click()
  await playing(page).toBe(false)
}

interface Row { keys: string; does: string; run: (page: Page) => Promise<void> }
const ROWS: Row[] = [
  {
    keys: 'Ctrl+K', does: 'toggles the command palette (input focused)',
    run: async (page) => {
      await page.keyboard.press('Control+k')
      await expect(page.getByTestId('palette')).toBeVisible()
      await expect(page.getByTestId('palette-input')).toBeFocused()
      await poll(page, (c) => c.rt.paletteOpen).toBe(true)
      await page.keyboard.press('Control+k')
      await expect(page.getByTestId('palette')).toHaveCount(0)
    },
  },
  {
    keys: 'Ctrl+J', does: 'opens the Assistant with its input focused',
    run: async (page) => {
      await page.keyboard.press('Control+j')
      await expect(page.getByTestId('assistant-pane')).toBeVisible()
      await expect(page.getByTestId('assistant-input')).toBeFocused()
    },
  },
  ...([['2', 'mapping', 'mapping'], ['3', 'playlist', 'playlist'], ['4', 'setup', 'regions'], ['1', 'timeline', 'timeline']] as const).map(([n, ws, panel]): Row => ({
    keys: `Alt+${n}`, does: `switches to the ${ws} workspace`,
    run: async (page) => {
      if (ws === 'timeline') { await page.keyboard.press('Alt+3'); await poll(page, (c) => c.rt.workspace).toBe('playlist') }
      await page.keyboard.press(`Alt+${n}`)
      await poll(page, (c) => c.rt.workspace).toBe(ws)
      await expect(page.getByTestId(`ws-${ws}`)).toHaveAttribute('aria-current', 'true')
      await expect(page.getByTestId(`panel-${panel}`)).toBeVisible()
    },
  })),
  {
    keys: 'Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y', does: 'undo and redo the last edit',
    run: async (page) => {
      const loop = () => poll(page, (c) => c.pj.doc.timelines[0].loop)
      await page.getByTestId('timeline-loop').click()
      await loop().toBe(true)
      await page.keyboard.press('Control+z')
      await loop().toBe(false)
      await expect(toast(page, 'Undid: Loop')).toBeVisible()
      await page.keyboard.press('Control+Shift+z')
      await loop().toBe(true)
      await page.keyboard.press('Control+z')
      await loop().toBe(false)
      await page.keyboard.press('Control+y')
      await loop().toBe(true)
    },
  },
  {
    keys: 'Space', does: 'plays / pauses the timeline when it has focus, and only then',
    run: async (page) => {
      await playing(page).toBe(true) // the show runs from boot
      await focusTimeline(page)
      await page.keyboard.press('Space')
      await playing(page).toBe(false)
      const t = await state(page, (c) => c.rt.play['timeline:tl_main'].time)
      await page.keyboard.press('Space')
      await playing(page).toBe(true)
      await poll(page, (c, t0) => c.rt.play['timeline:tl_main'].time > t0, 10_000, t).toBe(true)
      // focus in the Asset Browser: Space is not the timeline's
      await page.getByTestId('asset-row-a_logo').click()
      await poll(page, (c) => c.rt.focusedPanel).not.toBe('timeline')
      await page.keyboard.press('Space')
      await expect.poll(() => state(page, (c) => c.rt.play['timeline:tl_main'].playing), { timeout: 1500 }).toBe(true)
    },
  },
  {
    keys: 'S', does: 'splits the selected clip at the playhead (not while typing)',
    run: async (page) => {
      await pause(page) // playhead just after 100 s, inside Scene_02_Forest (42–113 s)
      const n = await state(page, (c) => c.pj.doc.timelines[0].clips.length)
      // typing "s" into the asset search (with the clip selected) does not split anything
      await page.getByTestId('clip-c_forest').click()
      const search = page.getByTestId('asset-search').locator('input')
      await search.press('s')
      await expect(search).toHaveValue('s')
      expect(await state(page, (c) => c.pj.doc.timelines[0].clips.length)).toBe(n)
      // click the clip again: the keys belong to the timeline now, not to the search field
      await page.getByTestId('clip-c_forest').click()
      await page.keyboard.press('s')
      await poll(page, (c) => c.pj.doc.timelines[0].clips.length).toBe(n + 1)
      await expect(search).toHaveValue('s')
      const at = await state(page, (c) => +c.rt.play['timeline:tl_main'].time.toFixed(2))
      await poll(page, (c) => c.pj.doc.timelines[0].clips.filter((k) => k.source.id === 'a_forest').map((k) => +k.start.toFixed(2)).sort((a, b) => a - b)).toEqual([42, at])
      await poll(page, (c) => c.pj.undoLabel).toBe('Split Scene_02_Forest.mov')
    },
  },
  {
    keys: 'Delete / Backspace', does: 'delete the selected clip with an Undo toast',
    run: async (page) => {
      await pause(page)
      await page.getByTestId('clip-c_logo1').click()
      await page.keyboard.press('Delete')
      const t = toast(page, 'Deleted Logo_Reveal.mov')
      await expect(t).toBeVisible()
      await poll(page, (c) => c.pj.doc.timelines[0].clips.some((k) => k.id === 'c_logo1')).toBe(false)
      await t.getByRole('button', { name: 'Undo' }).click()
      await poll(page, (c) => c.pj.doc.timelines[0].clips.some((k) => k.id === 'c_logo1')).toBe(true)
      await page.getByTestId('clip-c_finale').click()
      await page.keyboard.press('Backspace')
      await poll(page, (c) => c.pj.doc.timelines[0].clips.some((k) => k.id === 'c_finale')).toBe(false)
    },
  },
  {
    keys: '?', does: 'toggles the keyboard shortcuts overview',
    run: async (page) => {
      await page.keyboard.press('?')
      const help = page.getByTestId('shortcuts-help')
      await expect(help).toBeVisible()
      await expect(help).toContainText('Command palette')
      await expect(help).toContainText('Split at playhead')
      await page.keyboard.press('?')
      await expect(help).toHaveCount(0)
    },
  },
  {
    keys: 'Ctrl+Shift+P', does: 'switches edits between Live and Preview',
    run: async (page) => {
      await expect(page.getByTestId('mode-live')).toHaveAttribute('aria-checked', 'true')
      await page.keyboard.press('Control+Shift+p')
      await poll(page, (c) => c.pj.mode).toBe('preview')
      await expect(page.getByTestId('mode-preview')).toHaveAttribute('aria-checked', 'true')
      await page.keyboard.press('Control+Shift+p')
      await poll(page, (c) => c.pj.mode).toBe('live')
    },
  },
]

for (const r of ROWS) {
  test(`${r.keys} ${r.does}`, async ({ page }) => {
    await boot(page, { fast: false }) // no background commits on the undo stack
    await r.run(page)
  })
}

test('Escape closes the palette', async ({ page }) => {
  await boot(page)
  await page.keyboard.press('Control+k')
  await expect(page.getByTestId('palette')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('palette')).toHaveCount(0)
})

test('Escape closes the shortcuts overview', async ({ page }) => {
  // KNOWN ISSUE (src/core/shortcuts.ts): edit.escape preventDefault()s Escape on window before Reka's Dialog
  // sees it, and Reka does not dismiss a defaultPrevented Escape (same cause as context menus not closing).
  test.fail()
  await boot(page)
  await page.keyboard.press('?')
  await expect(page.getByTestId('shortcuts-help')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('shortcuts-help')).toHaveCount(0)
})
