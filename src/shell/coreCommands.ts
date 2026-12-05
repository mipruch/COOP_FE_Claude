// App-wide commands: navigation, undo/redo, Preview/Live, generic rename/delete/duplicate.
import { ArrowRight, Copy, LayoutGrid, Pencil, Redo2, Search, Sparkles, Trash2, Undo2, Eye, Radio, RotateCcw, Keyboard, Save, Bug, Crosshair, Network, Server, HardDrive } from 'lucide-vue-next'
import { defineCommands, selectAllFor, setContextProvider, type CommandCtx } from '@/core/commands'
import type { EntityKind, EntityRef } from '@/core/model'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { deleteEntity, duplicateEntity, findEntity, folderItems, KIND_LABEL } from '@/core/entities'
import { askText, confirm } from '@/ui/dialog'
import { dockApi, ensurePanel, hasPanel, closePanel, reveal, switchWorkspace } from './dock'
import { WORKSPACES } from './panels'

const ALL: EntityKind[] = ['asset', 'folder', 'timeline', 'playlist', 'playlistItem', 'clip', 'layer', 'cue', 'pc', 'display', 'region', 'group', 'mapping']
const RENAMABLE: EntityKind[] = ['asset', 'folder', 'timeline', 'playlist', 'clip', 'layer', 'cue', 'pc', 'display', 'region', 'group']
const DUPLICABLE: EntityKind[] = ['asset', 'timeline', 'playlist', 'clip', 'playlistItem', 'region', 'display', 'folder']

/** the selection the command acts on: all selected of the target's kind if the target is selected, else just the target */
export function targets(ctx: CommandCtx, kinds?: EntityKind[]): EntityRef[] {
  const t = ctx.target
  if (!t || (kinds && !kinds.includes(t.kind))) return []
  // the whole selection when the target is part of it (mixed kinds too, e.g. Ctrl+A in Timelines & Playlists)
  const sel = ctx.selection.filter((s) => !kinds || kinds.includes(s.kind))
  return sel.some((s) => s.kind === t.kind && s.id === t.id) ? sel : [t]
}

export function registerCoreCommands() {
  const pj = useProject()
  const rt = useRuntime()
  setContextProvider(() => ({ selection: rt.selection, target: rt.primary }))

  defineCommands([
    ...WORKSPACES.map((w, i) => ({
      id: `ws.${w.id}`, title: `Go to ${w.label} layout`, hint: 'Layout', group: 'Navigation' as const, icon: LayoutGrid, shortcut: w.key,
      run: () => switchWorkspace(w.id),
    })),
    { id: 'palette.open', title: 'Command palette', group: 'Navigation', icon: Search, shortcut: 'mod+k', hidden: true, run: () => { rt.paletteOpen = !rt.paletteOpen } },
    {
      id: 'assistant.toggle', title: 'Ask Assistant…', hint: 'AI', group: 'Assistant', icon: Sparkles, shortcut: 'mod+j',
      run: () => {
        if (hasPanel('assistant') && dockApi.value?.activePanel?.id === 'assistant') return closePanel('assistant')
        if (!hasPanel('assistant') && hasPanel('details')) dockApi.value?.addPanel({ id: 'assistant', component: 'panel', title: 'Assistant', params: { panel: 'assistant' }, position: { referencePanel: 'details', direction: 'within' } })
        else ensurePanel('assistant')
        setTimeout(() => (document.querySelector('[data-testid="assistant-input"]') as HTMLElement | null)?.focus(), 50)
      },
    },
    { id: 'edit.undo', title: () => `Undo ${pj.undoLabel}`, group: 'Edit', icon: Undo2, shortcut: 'mod+z', when: () => pj.canUndo, run: () => { const l = pj.undo(); if (l) rt.toast({ kind: 'info', title: `Undid: ${l}`, timeout: 1800 }) } },
    { id: 'edit.redo', title: 'Redo', group: 'Edit', icon: Redo2, shortcut: ['mod+shift+z', 'mod+y'], when: () => pj.canRedo, run: () => { pj.redo() } },
    { id: 'project.save', title: 'Save project', group: 'Actions', icon: Save, shortcut: 'mod+s', run: () => { pj.saveState = 'saved'; rt.toast({ kind: 'success', title: 'Project saved', timeout: 1500 }) } },
    {
      id: 'mode.toggle', title: () => (pj.mode === 'live' ? 'Switch edits to Preview' : 'Switch edits to Live'), group: 'Actions', icon: Eye, shortcut: 'mod+shift+p',
      run: () => { (document.querySelector(`[data-testid="mode-${pj.mode === 'live' ? 'preview' : 'live'}"]`) as HTMLElement | null)?.click() },
    },
    {
      id: 'live.take', title: () => `Take to Live (${pj.pending.length} pending)`, group: 'Actions', icon: Radio, shortcut: 'mod+shift+enter',
      when: () => pj.mode === 'preview' && pj.pending.length > 0,
      run: () => { const n = pj.pending.length; pj.takeToLive(); rt.toast({ kind: 'success', title: `${n} change${n > 1 ? 's' : ''} taken to Live`, body: 'The outputs now show the prepared state.' }) },
    },
    { id: 'live.discard', title: 'Discard preview changes', group: 'Actions', icon: RotateCcw, when: () => pj.mode === 'preview' && pj.pending.length > 0, run: () => pj.discard() },
    { id: 'help.shortcuts', title: 'Keyboard shortcuts', group: 'View', icon: Keyboard, shortcut: '?', run: () => { rt.shortcutsOpen = !rt.shortcutsOpen } },
    { id: 'debug.moderator', title: 'Test moderator panel', group: 'Debug', icon: Bug, shortcut: 'ctrl+shift+d', run: () => { rt.moderatorOpen = !rt.moderatorOpen } },
    {
      id: 'edit.selectAll', title: 'Select all', group: 'Edit', shortcut: 'mod+a', hidden: true,
      when: () => selectAllFor(rt.focusedPanel) !== null,
      run: () => { const all = selectAllFor(rt.focusedPanel) ?? []; rt.selection = all; for (const r of all) rt.lastByKind[r.kind] = r },
    },
    {
      id: 'edit.escape', title: 'Deselect', group: 'Edit', shortcut: 'escape', hidden: true,
      run: () => { if (rt.renaming) rt.renaming = null; else rt.select(null) },
    },
    { id: 'nav.pcs', title: 'Show PCs', group: 'Navigation', icon: Server, hidden: true, run: () => { ensurePanel('pcs') } },
    { id: 'nav.assets', title: 'Show Asset Browser', group: 'Navigation', icon: HardDrive, hidden: true, run: () => { ensurePanel('assets') } },

    // ---- generic object commands (context menus + shortcuts) ----
    {
      id: 'entity.rename', title: 'Rename', group: 'Edit', icon: Pencil, shortcut: 'f2', contexts: RENAMABLE, menuSection: 1, hidden: true,
      when: (c) => !!c.target && RENAMABLE.includes(c.target.kind),
      run: (c) => {
        rt.renaming = c.target
        // objects without an inline-editable label get a prompt fallback
        setTimeout(async () => {
          if (rt.renaming && !document.querySelector('[data-testid="rename-input"]')) {
            const e = findEntity(pj.doc, c.target!)
            rt.renaming = null
            const name = await askText(`Rename ${KIND_LABEL[c.target!.kind].toLowerCase()}`, e?.name ?? '')
            if (name && name !== e?.name) pj.commit(`Rename ${e?.name}`, (d) => { const x = findEntity(d, c.target!); if (x) x.name = name })
          }
        }, 120)
      },
    },
    {
      id: 'entity.duplicate', title: 'Duplicate', group: 'Edit', icon: Copy, shortcut: 'mod+d', contexts: DUPLICABLE, menuSection: 1, hidden: true,
      when: (c) => !!c.target && DUPLICABLE.includes(c.target.kind),
      run: (c) => {
        const ts = targets(c, DUPLICABLE)
        const made: EntityRef[] = []
        pj.commit(`Duplicate ${ts.length > 1 ? ts.length + ' items' : findEntity(pj.doc, ts[0])?.name}`, (d) => { for (const t of ts) { const id = duplicateEntity(d, t); if (id) made.push({ kind: t.kind, id }) } })
        if (made.length) { rt.select(null); for (const r of made) rt.select(r, 'add') } // the copies become the selection
      },
    },
    {
      id: 'entity.delete', title: 'Delete', group: 'Edit', icon: Trash2, shortcut: 'delete', contexts: ALL, menuSection: 9, danger: true, hidden: true,
      when: (c) => !!c.target && c.target.kind !== 'output',
      run: async (c) => {
        const ts = targets(c)
        if (!ts.length) return
        const name = ts.length > 1 ? (ts.every((x) => x.kind === ts[0].kind) ? `${ts.length} ${KIND_LABEL[ts[0].kind].toLowerCase()}s` : `${ts.length} items`) : findEntity(pj.doc, ts[0])?.name ?? KIND_LABEL[ts[0].kind]
        // a folder takes its contents with it: ask first when it is not empty
        const inside = ts.filter((t) => t.kind === 'folder').flatMap((t) => folderItems(pj.doc, t.id))
        if (inside.length && !(await confirm(`Delete ${name} and everything in it?`, `${inside.length} item${inside.length > 1 ? 's' : ''} inside will be deleted too: ${inside.slice(0, 5).map((r) => findEntity(pj.doc, r)?.name).join(', ')}${inside.length > 5 ? '…' : ''}. You can undo this.`, 'Delete', true))) return
        pj.commit(`Delete ${name}`, (d) => { for (const t of ts) deleteEntity(d, t) })
        rt.select(null)
        rt.toast({ kind: 'info', title: `Deleted ${name}`, action: { label: 'Undo', run: () => pj.undo() } })
      },
    },
    { id: 'entity.showMapping', title: 'Show in Mapping', group: 'Navigation', icon: Network, contexts: ['pc', 'region', 'group', 'display'], menuSection: 3, hidden: true, run: (c) => c.target && reveal(c.target, { panel: 'mapping', workspace: 'mapping' }) },
    { id: 'entity.showCanvas', title: 'Show in Canvas', group: 'Navigation', icon: Crosshair, contexts: ['region', 'group', 'display', 'clip'], menuSection: 3, hidden: true, run: (c) => c.target && reveal(c.target, { panel: 'canvas', workspace: 'timeline' }) },
    { id: 'entity.details', title: 'Show Details', group: 'Navigation', icon: ArrowRight, contexts: ALL, menuSection: 3, hidden: true, run: (c) => { if (c.target) { rt.select(c.target); ensurePanel(c.target.kind === 'pc' && hasPanel('pcDetails') ? 'pcDetails' : 'details') } } },
  ])
}
