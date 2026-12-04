// Shared helpers for the acceptance specs (UC1–UC10, UF0). Specs drive the real UI with mouse and
// keyboard and read the stores through `window.__coop` for state assertions.
import { readFileSync } from 'node:fs'
import { expect, type Locator, type Page } from '@playwright/test'
import type { DistributionEntry, PCRuntime, ProjectDoc, TranscodeJob } from '../../src/core/model'
import type { Signal } from '../../src/core/resolve'

export interface Coop {
  rt: {
    pcs: Record<string, PCRuntime>
    distribution: Record<string, Record<string, DistributionEntry>>
    transcode: TranscodeJob[]
    play: Record<string, { playing: boolean; time: number; rate: number }>
    selection: { kind: string; id: string; parentId?: string }[]
    primary: { kind: string; id: string } | null
    pcCounts: { total: number; online: number; warning: number; offline: number }
    distributingCount: number
    openTimeline: string[]
    openPlaylist: string
    workspace: string
    focusedPanel: string
    paletteOpen: boolean
    timeScale: number
    renaming: unknown
    [k: string]: unknown
  }
  pj: { doc: ProjectDoc; liveDoc: ProjectDoc; mode: 'live' | 'preview'; pending: string[]; canUndo: boolean; undoLabel: string; [k: string]: unknown }
  /** resolveSignal(liveDoc, pcStatus): what the outputs show right now */
  signal: () => Signal
  run: (id: string, target?: { kind: string; id: string } | null, args?: Record<string, unknown>) => unknown
}
declare global { interface Window { __coop: Coop } }

const DEMO = 'public/demo'

/** open the app on the default Timeline workspace; `fast` runs distribution / transcode 10× faster */
export async function boot(page: Page, { fast = true } = {}) {
  await page.goto('/')
  await expect(page.getByTestId('panel-timeline')).toBeVisible()
  await expect(page.getByTestId('timeline-pane')).toBeVisible()
  await page.waitForFunction(() => !!window.__coop)
  if (fast) await page.evaluate(() => { window.__coop.rt.timeScale = 10 })
}

/** read something from the stores (the function runs in the browser: no closures, pass `arg` instead) */
export function state<T, A = undefined>(page: Page, fn: (c: Coop, arg: A) => T, arg?: A): Promise<T> {
  return page.evaluate(`(${fn.toString()})(window.__coop, ${JSON.stringify(arg ?? null)})`) as Promise<T>
}
/** poll a store read until it matches */
export const poll = <T, A = undefined>(page: Page, fn: (c: Coop, arg: A) => T, timeout = 10_000, arg?: A) =>
  expect.poll(() => state(page, fn, arg), { timeout })

/** right-click an object and pick a context-menu item (optionally an item of its submenu) */
export async function contextMenu(page: Page, target: Locator, item: string | RegExp, sub?: string | RegExp) {
  await target.click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  const entry = menu.getByRole('menuitem', { name: item })
  if (!sub) return entry.click()
  await entry.hover()
  await entry.press('ArrowRight')
  await page.getByRole('menuitem', { name: sub }).last().click()
}

/** pick an option of a DS Select (Reka) by its testid */
export async function choose(page: Page, testid: string, option: string | RegExp) {
  await page.getByTestId(testid).click()
  await page.getByRole('option', { name: option }).click()
}

export async function switchWorkspace(page: Page, ws: 'timeline' | 'mapping' | 'playlist' | 'setup') {
  await page.getByTestId(`ws-${ws}`).click()
  await expect(page.getByTestId(`ws-${ws}`)).toHaveAttribute('aria-current', 'true')
}

/** bring a panel tab to the front (several panels share one tab group) */
export async function showTab(page: Page, panel: string) {
  await page.getByTestId(`tab-${panel}`).click()
  await expect(page.getByTestId(`panel-${panel}`)).toBeVisible()
}

export type Upload = { name: string; mimeType: string; buffer: Buffer }
/** a demo file as an in-memory upload, optionally renamed / retyped */
export function demoFile(file: string, name = file, mimeType = 'video/webm'): Upload {
  return { name, mimeType, buffer: readFileSync(`${DEMO}/${file}`) }
}

/** HTML5 drop of OS files onto an element (Playwright cannot drag files from the desktop) */
export async function dropFiles(page: Page, target: Locator, files: Upload[]) {
  const payload = files.map((f) => ({ name: f.name, type: f.mimeType, data: f.buffer.toString('base64') }))
  const dt = await page.evaluateHandle((fs) => {
    const d = new DataTransfer()
    for (const f of fs) d.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }))
    return d
  }, payload)
  await target.dispatchEvent('dragenter', { dataTransfer: dt })
  await target.dispatchEvent('dragover', { dataTransfer: dt })
  await target.dispatchEvent('drop', { dataTransfer: dt })
}

/**
 * screen point of a region / group / display in the WebGL Canvas (via the canvas dev helper), once
 * the view has stopped moving. Swiftshader renders slowly, so this waits on state, not on time.
 */
export async function canvasPoint(page: Page, ref: { kind: string; id: string }) {
  await page.waitForFunction(() => !!(window as unknown as { __canvas?: unknown }).__canvas)
  const read = () => page.evaluate((r) => (window as unknown as { __canvas: { project(r: unknown): { x: number; y: number } | null } }).__canvas.project(r), ref)
  let prev = ''
  await expect.poll(async () => { const p = JSON.stringify(await read()); const same = p === prev && p !== 'null'; prev = p; return same }, { intervals: [150] }).toBe(true)
  return (await read())!
}
/** what the Canvas has under a screen point */
export const canvasPick = (page: Page, p: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => (window as unknown as { __canvas: { pick(x: number, y: number): unknown } }).__canvas.pick(x, y), p)

/** HTML5-drag a row (asset, playlist…) onto a point of the Canvas */
export async function dragToCanvas(page: Page, from: Locator, p: { x: number; y: number }) {
  const pane = page.getByTestId('canvas-pane')
  const b = (await pane.boundingBox())!
  await from.dragTo(pane, { targetPosition: { x: p.x - b.x, y: p.y - b.y } })
}

export const toast =(page: Page, text: string | RegExp) => page.getByTestId('toast').filter({ hasText: text })

/** open the command palette with the keyboard and run the best match for `query` */
export async function palette(page: Page, query: string, pick?: string | RegExp) {
  await page.keyboard.press('Control+k')
  const input = page.getByTestId('palette-input')
  await expect(input).toBeVisible()
  await input.fill(query)
  if (pick) await page.getByTestId('palette').getByRole('option', { name: pick }).first().click()
  else await input.press('Enter')
}
