// canvas module entry: register commands. Called once from main.ts.
import { Box, Focus, Group, Monitor, Move, Plus, Radio, RotateCw, Scaling, Scan, SquareStack, Ungroup } from 'lucide-vue-next'
import { defineCommands, type CommandCtx } from '@/core/commands'
import type { EntityRef, Id } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { targets } from '@/shell/coreCommands'
import { addDisplay, addRegion, groupRegions, ungroup } from './ops'
import { requestFrame, ui } from './state'

/** regions a Group command acts on: the selected regions (or the right-clicked one plus the selection) */
const groupable = (c: CommandCtx) => (c.target?.kind === 'region' ? targets(c, ['region']) : c.selection.filter((s) => s.kind === 'region'))

export function register() {
  const pj = useProject()
  const rt = useRuntime()
  /** Live output locks regions: region-changing canvas commands are off while it shows (media stays editable) */
  const free = () => !ui.live
  const toolCmd = (tool: typeof ui.tool, key: string, title: string, icon: typeof Move) =>
    ({ id: `canvas.tool.${tool}`, title: `Canvas gizmo: ${title}`, group: 'View' as const, icon, shortcut: key, scope: 'canvas', hidden: true, run: () => { ui.tool = tool } })

  defineCommands([
    {
      id: 'canvas.addRegion', title: 'Add region', hint: 'Canvas', group: 'Mapping', icon: Plus, when: free,
      run: () => {
        let id: Id = ''
        pj.commit('Add region', (d) => { id = addRegion(d) })
        rt.select({ kind: 'region', id })
        requestFrame('all') // new regions go right of the board; keep them in view
      },
    },
    {
      id: 'canvas.addRegionToGroup', title: 'Add region to group', group: 'Mapping', icon: Plus, contexts: ['group'], menuSection: 2, hidden: true,
      when: (c) => free() && c.target?.kind === 'group',
      run: (c) => {
        let id: Id = ''
        pj.commit(`Add region to ${byId(pj.doc.groups, c.target!.id)?.name}`, (d) => { id = addRegion(d, c.target!.id) })
        rt.select({ kind: 'region', id })
      },
    },
    {
      id: 'canvas.addDisplay', title: 'Add display', hint: 'Canvas', group: 'Devices', icon: Monitor, when: free,
      run: () => {
        let id: Id = ''
        pj.commit('Add display', (d) => { id = addDisplay(d) })
        rt.select({ kind: 'display', id })
        ui.view = '3d' // displays live in the 3D room
      },
    },
    {
      id: 'canvas.group', title: (c) => `Group ${groupable(c).length} regions`, group: 'Mapping', icon: Group, shortcut: 'mod+g', contexts: ['region'], menuSection: 2,
      when: (c) => free() && groupable(c).length >= 2,
      run: (c) => {
        const ids = groupable(c).map((r) => r.id)
        let gid: Id | null = null
        pj.commit(`Group ${ids.length} regions`, (d) => { gid = groupRegions(d, ids) })
        if (!gid) return
        rt.select({ kind: 'group', id: gid })
        rt.toast({ kind: 'success', title: `Grouped ${ids.length} regions`, body: 'Content sent to the group now spans all of them.', action: { label: 'Undo', run: () => pj.undo() } })
      },
    },
    {
      id: 'canvas.ungroup', title: 'Ungroup', group: 'Mapping', icon: Ungroup, shortcut: 'mod+shift+g', contexts: ['group'], menuSection: 2,
      when: (c) => free() && c.target?.kind === 'group',
      run: (c) => {
        const g = byId(pj.doc.groups, c.target!.id)
        if (!g) return
        const lost = pj.doc.timelines.flatMap((t) => t.layers).filter((l) => l.target?.kind === 'group' && l.target.id === g.id).length + (g.feed ? 1 : 0)
        let ids: Id[] = []
        pj.commit(`Ungroup ${g.name}`, (d) => { ids = ungroup(d, g.id) })
        rt.selection = ids.map((id): EntityRef => ({ kind: 'region', id }))
        rt.toast({ kind: lost ? 'warning' : 'info', title: `Ungrouped ${g.name}`, body: lost ? `${lost} layer/feed targeting the group no longer plays on these regions.` : undefined, action: { label: 'Undo', run: () => pj.undo() } })
      },
    },
    { id: 'canvas.toggle3d', title: () => (ui.view === '2d' ? 'Canvas: 3D view' : 'Canvas: Front 2D view'), group: 'View', icon: Box, shortcut: 'v', scope: 'canvas', run: () => { ui.view = ui.view === '2d' ? '3d' : '2d' } },
    { id: 'canvas.frame', title: 'Canvas: frame selection', group: 'View', icon: Focus, shortcut: 'f', scope: 'canvas', run: () => requestFrame('selection') },
    { id: 'canvas.frameAll', title: 'Canvas: frame all', group: 'View', icon: Scan, shortcut: 'home', scope: 'canvas', run: () => requestFrame('all') },
    { id: 'canvas.mode', title: () => (ui.mode === 'media' ? 'Canvas: edit Regions' : 'Canvas: edit Media'), group: 'View', icon: SquareStack, shortcut: 'tab', scope: 'canvas', run: () => { ui.mode = ui.mode === 'media' ? 'regions' : 'media' } },
    { id: 'canvas.liveOutput', title: () => (ui.live ? 'Canvas: show prepared state' : 'Canvas: show live output'), group: 'View', icon: Radio, run: () => { ui.live = !ui.live } },
    toolCmd('translate', 'w', 'move', Move),
    toolCmd('rotate', 'e', 'rotate', RotateCw),
    toolCmd('scale', 'r', 'scale', Scaling),
  ])
}
