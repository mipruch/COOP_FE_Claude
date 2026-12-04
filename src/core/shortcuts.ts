// Global keyboard dispatcher. Focus-aware: scoped shortcuts fire only in their panel,
// and nothing but modifier combos fires while typing in an input.
import { allCommands, isEnabled, isMac, makeCtx, type Command } from './commands'

const KEY_ALIAS: Record<string, string> = { ' ': 'space', '+': 'plus', '=': 'plus', '-': 'minus', esc: 'escape', del: 'delete' }

function normKey(e: KeyboardEvent): string {
  // use physical digits so ⌥1 works on mac (where e.key is "¡")
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5)
  if (e.code === 'Minus') return 'minus'
  if (e.code === 'Equal') return 'plus'
  if (e.key === '?' ) return '?'
  if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.metaKey || e.ctrlKey)) return e.code.slice(3).toLowerCase()
  const k = e.key.toLowerCase()
  return KEY_ALIAS[k] ?? k
}

export function matches(spec: string, e: KeyboardEvent): boolean {
  const parts = spec.toLowerCase().split('+')
  const key = parts.pop()!
  const want = new Set(parts)
  const mod = isMac ? e.metaKey : e.ctrlKey
  // off mac, "ctrl" and "mod" are the same key (Ctrl), so ctrl+shift+d must count as mod
  if ((want.has('mod') || (!isMac && want.has('ctrl'))) !== mod) return false
  if (want.has('shift') !== e.shiftKey && key !== '?') return false
  if (want.has('alt') !== e.altKey) return false
  if (isMac && want.has('ctrl') !== e.ctrlKey) return false
  const k = normKey(e)
  if (key === 'delete') return k === 'delete' || k === 'backspace'
  return k === key
}

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null
  if (!el) return false
  return el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes((el as HTMLInputElement).type))
}

export function installShortcuts(getFocusedPanel: () => string) {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return
    // an open Reka menu/dialog/popover owns Escape (it closes itself); don't also deselect
    if (e.key === 'Escape' && document.querySelector('[data-dismissable-layer]')) return
    const typing = isTyping(e.target)
    const panel = getFocusedPanel()
    const ctx = makeCtx()
    // scoped commands win over global ones
    const cands = allCommands()
      .filter((c) => c.shortcut)
      .sort((a, b) => Number(!!b.scope) - Number(!!a.scope))
    for (const c of cands as Command[]) {
      const specs = Array.isArray(c.shortcut) ? c.shortcut : [c.shortcut!]
      if (!specs.some((s) => matches(s, e))) continue
      if (c.scope && panel !== c.scope && !panel.startsWith(c.scope + ':')) continue
      if (typing && !(e.metaKey || e.ctrlKey) && !specs.some((s) => s.startsWith('escape'))) continue
      if (typing && (e.metaKey || e.ctrlKey) && ['z', 'a', 'c', 'v', 'x'].includes(e.key.toLowerCase())) continue // native text editing
      if (!isEnabled(c, ctx)) continue
      e.preventDefault()
      e.stopPropagation()
      void c.run(ctx)
      return
    }
  }, { capture: false })
}
