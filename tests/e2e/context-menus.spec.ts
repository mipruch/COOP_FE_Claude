// Context menus: every object offers the same Rename (inline, F2) / Duplicate / Delete (toast with Undo)
// through one command registry. Table-driven: asset, clip, PC, region and playlist × each action.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { boot, contextMenu, poll, showTab, state, switchWorkspace, toast } from './helpers'

type Col = 'assets' | 'clips' | 'pcs' | 'regions' | 'playlists'
type Action = 'rename-menu' | 'rename-f2' | 'duplicate' | 'delete'
interface Case {
  kind: string; id: string; name: string; col: Col
  open: (page: Page) => Promise<void>
  /** inline rename in the row (false: a timeline clip has no editable label → prompt fallback) */
  inline: boolean
  /** name of the duplicate, or null if the kind cannot be duplicated */
  copy: string | null
  /** test id of the Details view that shows the selected object */
  details: string
}

const CASES: Case[] = [
  { kind: 'asset', id: 'a_logo', name: 'Logo_Reveal.mov', col: 'assets', inline: true, copy: 'Logo_Reveal.mov copy', details: 'asset-details', open: async () => {} },
  { kind: 'clip', id: 'c_logo1', name: 'Logo_Reveal.mov', col: 'clips', inline: false, copy: 'Logo_Reveal.mov', details: 'details-clip', open: stopShow },
  { kind: 'pc', id: 'pc_srv', name: 'MEDIA-SRV-01', col: 'pcs', inline: true, copy: null, details: 'pc-details', open: (page) => showTab(page, 'pcs') },
  { kind: 'region', id: 'r_tv', name: 'TV', col: 'regions', inline: true, copy: 'TV copy', details: 'region-details', open: (page) => switchWorkspace(page, 'setup') },
  { kind: 'playlist', id: 'pl_preshow', name: 'Pre-show', col: 'playlists', inline: true, copy: 'Pre-show copy', details: 'playlist-details', open: async () => {} },
]

/** KNOWN ISSUES (see docs/test-report.md); these steps are expected to fail until fixed:
 *  - rename (menu and F2): every InlineName showing the entity enters edit mode at once (asset row + Asset
 *    Details, playlist row + Playlist Details, region row + Mapping graph node), so two editors open and steal
 *    focus from each other; the first blur ends the rename (src/ui/InlineName.vue). From the menu, Reka also
 *    returns focus to the trigger row after the item is chosen, which blurs the input as well.
 *  - duplicate: duplicateEntity() calls structuredClone() on reactive proxies → DataCloneError, nothing is
 *    duplicated (src/core/entities.ts); affects the menu item and Ctrl+D for every kind. */
const KNOWN: Partial<Record<Action, string[]>> = {
  'rename-menu': ['asset', 'region', 'playlist'],
  'rename-f2': ['asset', 'region', 'playlist'],
  duplicate: ['asset', 'clip', 'region', 'playlist'],
}

/** exactly one inline editor, in the row, focused and holding the current name */
async function editor(page: Page, row: Locator, name: string) {
  await expect(page.getByTestId('rename-input')).toHaveCount(1)
  const input = row.getByTestId('rename-input')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue(name)
  return input
}

async function stopShow(page: Page) {
  await page.getByTestId('timeline-play').click()
  await poll(page, (x) => x.rt.play['timeline:tl_main'].playing).toBe(false)
}
const testId = (c: Case, id = c.id) => (c.kind === 'clip' ? `clip-${id}` : `${c.kind}-row-${id}`)
/** all names of the case's collection */
const names = (page: Page, c: Case) => state(page, (x, col) => (col === 'clips' ? x.pj.doc.timelines[0].clips : (x.pj.doc[col] as { name: string }[])).map((e) => e.name), c.col)
const nameOf = (page: Page, c: Case) => poll(page, (x, a) => (a.col === 'clips' ? x.pj.doc.timelines[0].clips : (x.pj.doc[a.col] as { id: string; name: string }[])).find((e) => e.id === a.id)?.name ?? null, 10_000, { col: c.col, id: c.id })

async function setup(page: Page, c: Case, action: Action) {
  if (KNOWN[action]?.includes(c.kind)) test.fail(true, `known issue: ${action} on ${c.kind}`)
  await boot(page, { fast: false }) // keep background commits off the undo stack
  await c.open(page)
  const row = page.getByTestId(testId(c))
  await expect(row).toBeVisible()
  return row
}
/** click the row: the object is selected and Details show it (the usual state before renaming) */
async function select(page: Page, c: Case, row: Locator) {
  await row.click()
  await poll(page, (x) => x.rt.primary).toEqual({ kind: c.kind, id: c.id })
  await expect(page.getByTestId(c.details)).toBeVisible()
}

for (const c of CASES) {
  test.describe(`${c.kind} (${c.name})`, () => {
    const renamed = `${c.name} (renamed)`

    test('right-click → Rename edits the name in place; Enter commits; Ctrl+Z restores', async ({ page }) => {
      const row = await setup(page, c, 'rename-menu')
      await select(page, c, row)
      if (c.inline) {
        await contextMenu(page, row, /^Rename/)
        const input = await editor(page, row, c.name)
        await input.fill(renamed)
        await input.press('Enter')
      } else {
        page.once('dialog', (d) => { expect(d.type()).toBe('prompt'); void d.accept(renamed) })
        await contextMenu(page, row, /^Rename/)
      }
      await nameOf(page, c).toBe(renamed)
      await expect(row).toContainText(renamed)
      await poll(page, (x) => x.pj.undoLabel).toBe(`Rename ${c.name}`)
      await page.keyboard.press('Control+z')
      await nameOf(page, c).toBe(c.name)
    })

    test('F2 renames the selected object; Escape cancels, Enter commits', async ({ page }) => {
      const row = await setup(page, c, 'rename-f2')
      await select(page, c, row)
      if (c.inline) {
        await page.keyboard.press('F2')
        const input = await editor(page, row, c.name)
        await input.fill('discarded')
        await input.press('Escape')
        await expect(input).toHaveCount(0)
        await nameOf(page, c).toBe(c.name)
        await page.keyboard.press('F2')
        await (await editor(page, row, c.name)).fill(renamed)
        await row.getByTestId('rename-input').press('Enter')
      } else {
        page.once('dialog', (d) => void d.dismiss())
        await page.keyboard.press('F2')
        await poll(page, (x) => x.rt.renaming).toBeNull()
        await nameOf(page, c).toBe(c.name)
        page.once('dialog', (d) => void d.accept(renamed))
        await page.keyboard.press('F2')
      }
      await nameOf(page, c).toBe(renamed)
    })

    test(c.copy ? 'right-click → Duplicate adds a selected copy (one undo step)' : 'Duplicate is not offered', async ({ page }) => {
      const row = await setup(page, c, 'duplicate')
      await row.click({ button: 'right' })
      const menu = page.getByTestId('context-menu')
      await expect(menu).toBeVisible()
      if (!c.copy) {
        await expect(menu.getByRole('menuitem', { name: /^Duplicate/ })).toHaveCount(0)
        return
      }
      const before = await names(page, c)
      await menu.getByRole('menuitem', { name: /^Duplicate/ }).click()
      await expect.poll(() => names(page, c)).toHaveLength(before.length + 1)
      expect((await names(page, c)).filter((n) => n === c.copy).length).toBe(before.filter((n) => n === c.copy).length + 1)
      await poll(page, (x, a) => x.rt.primary?.kind === a.kind && x.rt.primary.id !== a.id, 10_000, { kind: c.kind, id: c.id }).toBe(true) // the copy is selected
      const dup = await state(page, (x) => x.rt.primary!.id)
      await expect(page.getByTestId(testId(c, dup))).toBeVisible()
      await poll(page, (x) => x.pj.undoLabel).toBe(`Duplicate ${c.name}`)
      await page.keyboard.press('Control+z')
      await expect.poll(() => names(page, c)).toHaveLength(before.length)
    })

    test('right-click → Delete removes it; the toast\'s Undo brings it back', async ({ page }) => {
      const row = await setup(page, c, 'delete')
      await contextMenu(page, row, /^Delete/)
      const t = toast(page, `Deleted ${c.name}`)
      await expect(t).toBeVisible()
      await nameOf(page, c).toBeNull()
      await expect(row).toHaveCount(0)
      await t.getByRole('button', { name: 'Undo' }).click()
      await nameOf(page, c).toBe(c.name)
      await expect(row).toBeVisible()
    })
  })
}

test('the menu lists the object\'s commands with their shortcuts; right-click selects', async ({ page }) => {
  await boot(page)
  await page.getByTestId('asset-row-a_logo').click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu.getByRole('menuitem', { name: /^Rename/ })).toContainText('F2')
  await expect(menu.getByRole('menuitem', { name: /^Duplicate/ })).toContainText('Ctrl+D')
  await expect(menu.getByRole('menuitem', { name: /^Delete/ })).toContainText('⌫')
  await expect(menu.getByRole('menuitem', { name: /^Send to region/ })).toBeVisible()
  await poll(page, (x) => x.rt.primary).toEqual({ kind: 'asset', id: 'a_logo' })
  await page.mouse.click(5, 1000) // click away closes it
  await expect(menu).toHaveCount(0)
})

test('Escape closes an open context menu', async ({ page }) => {
  // KNOWN ISSUE (src/core/shortcuts.ts): the global edit.escape shortcut preventDefault()s Escape on window, and
  // Reka's DismissableLayer only dismisses when the event is not defaultPrevented → the menu stays open.
  test.fail()
  await boot(page)
  await page.getByTestId('asset-row-a_logo').click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0, { timeout: 3000 })
})
