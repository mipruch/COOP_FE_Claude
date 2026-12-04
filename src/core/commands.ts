// Command registry: ONE code path per user action. Keyboard shortcuts, the command
// palette, context menus and assistant action chips all call `runCommand`.
import { reactive, type Component } from 'vue'
import type { EntityKind, EntityRef } from './model'

export interface CommandCtx {
  /** current selection (all kinds) */
  selection: EntityRef[]
  /** the object a context menu was opened on / palette picked; falls back to primary selection */
  target: EntityRef | null
  /** free-form args (e.g. from assistant actions) */
  args?: Record<string, unknown>
}

export interface Command {
  id: string
  title: string | ((ctx: CommandCtx) => string)
  group: 'Navigation' | 'Actions' | 'Edit' | 'Playback' | 'View' | 'Devices' | 'Media' | 'Mapping' | 'Assistant' | 'Debug'
  icon?: Component
  /** e.g. "mod+shift+n", "alt+1", "space", "delete", "f2", "?" (mod = ⌘ on mac, Ctrl elsewhere) */
  shortcut?: string | string[]
  /** shortcut only fires when the focused panel is (or starts with "<scope>:") one of these ids */
  scope?: string | string[]
  /** entity kinds whose context menu shows this command */
  contexts?: EntityKind[]
  /** palette subtitle, e.g. "Layout", "Choose a PC" */
  hint?: string
  danger?: boolean
  /** separator group inside context menus */
  menuSection?: number
  /** ask for an entity before running (palette second step) */
  pick?: { kind: EntityKind; placeholder: string; filter?: (ref: EntityRef) => boolean }
  /** fixed value list (context submenu, e.g. playback mode / speed / layer); run gets `ctx.args.choice` */
  choices?: (ctx: CommandCtx) => { id: string; label: string; hint?: string; checked?: boolean }[]
  /** hidden from palette (context-menu-only or internal) */
  hidden?: boolean
  when?: (ctx: CommandCtx) => boolean
  run: (ctx: CommandCtx) => void | Promise<void>
}

const registry = reactive(new Map<string, Command>())

export function defineCommands(cmds: Command[]) {
  for (const c of cmds) registry.set(c.id, c)
}
export const getCommand = (id: string) => registry.get(id)
export const allCommands = () => [...registry.values()]
export const titleOf = (c: Command, ctx: CommandCtx) => (typeof c.title === 'function' ? c.title(ctx) : c.title)

let ctxProvider: () => Omit<CommandCtx, 'target'> & { target?: EntityRef | null } = () => ({ selection: [], target: null })
/** shell installs a provider that reads the runtime store's selection */
export function setContextProvider(fn: typeof ctxProvider) { ctxProvider = fn }

export function makeCtx(target?: EntityRef | null, args?: Record<string, unknown>): CommandCtx {
  const base = ctxProvider()
  const sel = base.selection
  return { selection: sel, target: target ?? base.target ?? sel[sel.length - 1] ?? null, args }
}

export function isEnabled(c: Command, ctx: CommandCtx) {
  return !c.when || c.when(ctx)
}

export async function runCommand(id: string, target?: EntityRef | null, args?: Record<string, unknown>) {
  const c = registry.get(id)
  if (!c) return console.warn('unknown command', id)
  const ctx = makeCtx(target, args)
  if (!isEnabled(c, ctx)) return
  await c.run(ctx)
}

export const inScope = (scope: Command['scope'], panel: string) =>
  !scope || (Array.isArray(scope) ? scope : [scope]).some((s) => panel === s || panel.startsWith(s + ':'))

// ---------- select all (mod+A): each panel registers what "everything" means for it ----------
const selectAllProviders = new Map<string, () => EntityRef[]>()
/** `panel` is a dock panel id (matched like a command scope); the provider returns the panel's visible objects */
export function registerSelectAll(panel: string, fn: () => EntityRef[]) { selectAllProviders.set(panel, fn) }
export function selectAllFor(panel: string): EntityRef[] | null {
  for (const [k, fn] of selectAllProviders) if (inScope(k, panel)) return fn()
  return null
}

/** commands for a context menu on `kind`, grouped by menuSection */
export function contextCommands(kind: EntityKind, target: EntityRef): { cmd: Command; ctx: CommandCtx }[] {
  const ctx = makeCtx(target)
  return allCommands()
    .filter((c) => c.contexts?.includes(kind) && isEnabled(c, ctx))
    .sort((a, b) => (a.menuSection ?? 5) - (b.menuSection ?? 5))
    .map((cmd) => ({ cmd, ctx }))
}

// ---------- shortcut display ----------
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const GLYPH: Record<string, string> = {
  mod: isMac ? '⌘' : 'Ctrl', shift: '⇧', alt: isMac ? '⌥' : 'Alt', ctrl: isMac ? '⌃' : 'Ctrl', enter: '↵', delete: '⌫',
  backspace: '⌫', escape: 'esc', space: 'Space', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', tab: 'Tab',
  home: 'Home', end: 'End', plus: '+', minus: '−',
}
export function shortcutLabel(s?: string | string[]): string {
  const first = Array.isArray(s) ? s[0] : s
  if (!first) return ''
  return first.split('+').map((p) => GLYPH[p] ?? p.toUpperCase()).join(isMac ? '' : '+')
}
