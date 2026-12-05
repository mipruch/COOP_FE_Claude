// mapping module: regions & groups, output → region mappings, the node graph and crop editing.
import { shallowRef } from 'vue'
import type { VueFlowStore } from '@vue-flow/core'
import { Crop, Eraser, Group, LayoutGrid, Maximize, SquarePlus, Ungroup, Unlink, ZoomIn, ZoomOut, FolderInput, LogOut } from 'lucide-vue-next'
import { defineCommands, type CommandCtx } from '@/core/commands'
import type { EntityRef, Id, ProjectDoc, SourceRef } from '@/core/model'
import { identity, uid } from '@/core/model'
import { byId } from '@/core/resolve'
import { deleteEntity, setFeed, sourceName } from '@/core/entities'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { ensurePanel } from '@/shell/dock'
import { groupRegions as groupInPlace, regionWorld } from '@/modules/canvas/ops'
import { matrixPose, poseMatrix } from '@/modules/canvas/math'
import { setTarget } from '@/modules/timeline/index'
import { timelineOfLayer } from '@/modules/timeline/state'
import { autoLayout, TARGET_X, type Pos } from './graph'

/** the Vue Flow instance of the Mapping pane (set on pane ready) – used by fit/zoom commands */
export const flow = shallowRef<VueFlowStore | null>(null)
const FULL = { x: 0, y: 0, w: 1, h: 1 }

const nextName = (names: string[], base: string) => { let n = names.length + 1; while (names.includes(`${base} ${n}`)) n++; return `${base} ${n}` }
function freeSlot(d: ProjectDoc): Pos {
  const ys = Object.entries(d.graph.positions).filter(([k]) => !k.startsWith('pc:')).map(([, p]) => p.y)
  return { x: TARGET_X, y: (ys.length ? Math.max(...ys) : 0) + 220 }
}
/** turn a grouped region's (group-relative) pose into its world pose, so it stays where it is when it leaves the group */
function toWorld(d: ProjectDoc, rid: Id) {
  const r = byId(d.regions, rid), w = regionWorld(d, rid)
  if (r && w) r.pose = w
}

export function newRegion(at?: Pos): Id {
  const pj = useProject()
  const rt = useRuntime()
  const id = uid('r')
  pj.commit('New region', (d) => {
    const n = d.regions.filter((r) => !r.groupId).length // new regions abut (1920 px = 1.92 m), so grouping them spans without gaps
    d.regions.push({ id, name: nextName(d.regions.map((r) => r.name), 'Region'), width: 1920, height: 1080, groupId: null, feed: null, scaling: 'fit', pose: { ...identity(), pos: { x: -4 + n * 1.92, y: 1.2, z: 6 } } })
    d.graph.positions[`region:${id}`] = at ?? freeSlot(d)
  })
  rt.select({ kind: 'region', id })
  rt.revealTick++
  return id
}

/** group regions into a new spanning group without moving them (UC6, canvas ops); with no regions creates an empty group */
export function groupRegions(ids: Id[], at?: Pos): Id {
  const pj = useProject()
  const rt = useRuntime()
  let gid = uid('g')
  pj.commit(ids.length ? `Group ${ids.length} regions` : 'New region group', (d) => {
    const firstPos = ids.map((id) => d.graph.positions[`region:${id}`]).find(Boolean)
    const made = groupInPlace(d, ids)
    if (made) gid = made
    else d.groups.push({ id: gid, name: nextName(d.groups.map((g) => g.name), 'Group'), regionIds: [], feed: null, scaling: 'fill', pose: { ...identity(), pos: { x: 0, y: 1.6, z: 0 } } })
    for (const id of ids) delete d.graph.positions[`region:${id}`]
    for (const k of Object.keys(d.graph.positions)) if (k.startsWith('group:') && !byId(d.groups, k.slice(6))) delete d.graph.positions[k] // emptied groups
    d.graph.positions[`group:${gid}`] = at ?? firstPos ?? freeSlot(d)
  })
  rt.select({ kind: 'group', id: gid })
  rt.revealTick++
  return gid
}

export function ungroup(gid: Id) {
  const pj = useProject()
  const rt = useRuntime()
  const g = byId(pj.doc.groups, gid)
  if (!g) return
  const lostFeed = g.feed ? sourceName(pj.doc, g.feed) : null
  pj.commit(`Ungroup ${g.name}`, (d) => {
    const base = d.graph.positions[`group:${gid}`] ?? freeSlot(d)
    byId(d.groups, gid)!.regionIds.forEach((rid, i) => { toWorld(d, rid); d.graph.positions[`region:${rid}`] = { x: base.x + i * 30, y: base.y + i * 180 } })
    delete d.graph.positions[`group:${gid}`]
    deleteEntity(d, { kind: 'group', id: gid })
  })
  rt.toast({ kind: 'info', title: `Ungrouped ${g.name}`, body: lostFeed ? `Its content (${lostFeed}) was removed – set a feed per region.` : undefined, action: { label: 'Undo', run: () => pj.undo() } })
}

export function addToGroup(rids: Id[], gid: Id) {
  const pj = useProject()
  const g = byId(pj.doc.groups, gid)
  if (!g) return
  pj.commit(`Add to ${g.name}`, (d) => {
    const grp = byId(d.groups, gid)!
    for (const rid of rids) {
      const r = byId(d.regions, rid)
      if (!r || r.groupId === gid) continue
      toWorld(d, rid)
      for (const o of d.groups) o.regionIds = o.regionIds.filter((x) => x !== rid)
      r.groupId = gid
      r.pose = matrixPose(poseMatrix(grp.pose).invert().multiply(poseMatrix(r.pose)))
      grp.regionIds.push(rid)
      delete d.graph.positions[`region:${rid}`]
    }
  })
}

export function removeFromGroup(rids: Id[]) {
  const pj = useProject()
  pj.commit(rids.length > 1 ? `Remove ${rids.length} regions from group` : 'Remove from group', (d) => {
    for (const rid of rids) {
      const r = byId(d.regions, rid)
      if (!r?.groupId) continue
      const at = d.graph.positions[`group:${r.groupId}`]
      toWorld(d, rid)
      for (const g of d.groups) g.regionIds = g.regionIds.filter((x) => x !== rid)
      r.groupId = null
      d.graph.positions[`region:${rid}`] = at ? { x: at.x + 280, y: at.y } : freeSlot(d)
    }
  })
}

/** put content on a region/group (drops, Details select). Toasts what it replaced. */
export function feed(target: { kind: 'region' | 'group'; id: Id }, source: SourceRef | null) {
  const pj = useProject()
  const rt = useRuntime()
  const e = target.kind === 'region' ? byId(pj.doc.regions, target.id) : byId(pj.doc.groups, target.id)
  if (!e) return
  let replaced: string[] = []
  pj.commit(source ? `Show ${sourceName(pj.doc, source)} on ${e.name}` : `Clear ${e.name}`, (d) => { replaced = setFeed(d, target, source).replaced })
  if (replaced.length) rt.toast({ kind: 'info', title: `${e.name} now shows ${sourceName(pj.doc, source)}`, body: `Replaced: ${replaced.join(', ')}`, action: { label: 'Undo', run: () => pj.undo() } })
}

/** drop of a timeline layer (header drag) on a region / group: route the layer there. False if the payload is no layer. */
export function assignLayer(refs: EntityRef[], target: { kind: 'region' | 'group'; id: Id }): boolean {
  const l = refs.length === 1 && refs[0].kind === 'layer' ? refs[0] : null
  const tlId = l && (l.parentId ?? timelineOfLayer(useProject().doc, l.id)?.id)
  if (!l || !tlId) return false
  setTarget(tlId, l.id, target)
  return true
}

export function connect(pcId: Id, outputId: Id, regionId: Id) {
  const pj = useProject()
  const pc = byId(pj.doc.pcs, pcId)
  const r = byId(pj.doc.regions, regionId)
  const id = uid('m')
  pj.commit(`Map ${pc?.name} ${pc?.outputs.find((o) => o.id === outputId)?.name} → ${r?.name}`, (d) => { d.mappings.push({ id, pcId, outputId, regionId, crop: { ...FULL } }) })
  return id
}
export function disconnect(ids: Id[]) {
  const pj = useProject()
  pj.commit(ids.length > 1 ? `Disconnect ${ids.length} mappings` : 'Disconnect', (d) => { d.mappings = d.mappings.filter((m) => !ids.includes(m.id)) })
}

const regionsOf = (c: CommandCtx) => c.selection.filter((s) => s.kind === 'region').map((s) => s.id)
const mappingOf = (c: CommandCtx) => (c.target?.kind === 'mapping' ? c.target.id : null)

export function register() {
  const pj = useProject()
  const rt = useRuntime()
  const groupCmd = (id: string, scope: string, hidden = false) => ({
    id, scope, hidden, group: 'Mapping' as const, icon: Group, shortcut: 'mod+g', contexts: hidden ? undefined : ['region' as const], menuSection: 4,
    title: (c: CommandCtx) => (regionsOf(c).length ? `Group ${regionsOf(c).length} region${regionsOf(c).length > 1 ? 's' : ''}` : 'New region group'),
    hint: 'Content spans all regions of a group',
    run: (c: CommandCtx) => { groupRegions(regionsOf(c)) },
  })
  defineCommands([
    { id: 'region.new', title: 'New region', hint: 'Mapping', group: 'Mapping', icon: SquarePlus, shortcut: 'mod+shift+n', scope: 'regions', run: () => { newRegion() } },
    groupCmd('region.group', 'regions', true), // ponytail: menu/palette entry is canvas.group; this is the scoped shortcut
    groupCmd('mapping.group', 'mapping', true),
    {
      id: 'region.ungroup', title: 'Ungroup', group: 'Mapping', icon: Ungroup, shortcut: 'mod+shift+g', scope: 'regions', hidden: true, // menu entry: canvas.ungroup
      when: (c) => c.target?.kind === 'group', run: (c) => ungroup(c.target!.id),
    },
    {
      id: 'region.addToGroup', title: 'Add to group', group: 'Mapping', icon: FolderInput, contexts: ['region'], menuSection: 4, pick: { kind: 'group', placeholder: 'Choose a region group' },
      when: (c) => c.target?.kind === 'region' && pj.doc.groups.length > 0,
      run: (c) => { const g = c.args?.picked as EntityRef | undefined; if (g?.kind === 'group' && c.target) addToGroup(c.selection.some((s) => s.id === c.target!.id) ? regionsOf(c) : [c.target.id], g.id) },
    },
    {
      id: 'region.removeFromGroup', title: 'Remove from group', group: 'Mapping', icon: LogOut, contexts: ['region'], menuSection: 4,
      when: (c) => c.target?.kind === 'region' && !!byId(pj.doc.regions, c.target.id)?.groupId, run: (c) => removeFromGroup([c.target!.id]),
    },
    {
      id: 'region.clearFeed', title: 'Clear feed', group: 'Mapping', icon: Eraser, contexts: ['region', 'group'], menuSection: 2,
      when: (c) => (c.target?.kind === 'region' ? !!byId(pj.doc.regions, c.target.id)?.feed : c.target?.kind === 'group' ? !!byId(pj.doc.groups, c.target.id)?.feed : false),
      run: (c) => feed(c.target as { kind: 'region' | 'group'; id: Id }, null),
    },
    { id: 'mapping.disconnect', title: 'Disconnect', group: 'Mapping', icon: Unlink, contexts: ['mapping'], menuSection: 2, when: (c) => !!mappingOf(c), run: (c) => { disconnect([mappingOf(c)!]); rt.select(null) } },
    {
      id: 'mapping.editCrop', title: 'Edit crop…', hint: 'Region Selection', group: 'Mapping', icon: Crop, contexts: ['mapping'], menuSection: 2,
      when: (c) => !!mappingOf(c), run: (c) => { rt.select(c.target); ensurePanel('regionSelection') },
    },
    {
      id: 'mapping.resetCrop', title: 'Reset crop to full output', group: 'Mapping', icon: Maximize, contexts: ['mapping'], menuSection: 2,
      when: (c) => { const m = mappingOf(c) && byId(pj.doc.mappings, mappingOf(c)!); return !!m && (m.crop.x !== 0 || m.crop.y !== 0 || m.crop.w !== 1 || m.crop.h !== 1) },
      run: (c) => pj.commit('Reset crop', (d) => { const m = byId(d.mappings, mappingOf(c)!); if (m) m.crop = { ...FULL } }),
    },
    { id: 'mapping.fit', title: 'Fit graph to view', group: 'View', icon: Maximize, shortcut: 'f', scope: 'mapping', run: () => { void flow.value?.fitView({ padding: 0.15, duration: 250 }) } },
    { id: 'mapping.zoomIn', title: 'Zoom in', group: 'View', icon: ZoomIn, shortcut: 'plus', scope: 'mapping', hidden: true, run: () => { void flow.value?.zoomIn({ duration: 150 }) } },
    { id: 'mapping.zoomOut', title: 'Zoom out', group: 'View', icon: ZoomOut, shortcut: 'minus', scope: 'mapping', hidden: true, run: () => { void flow.value?.zoomOut({ duration: 150 }) } },
    {
      id: 'mapping.autoLayout', title: 'Auto-layout mapping graph', group: 'Mapping', icon: LayoutGrid,
      run: () => { pj.commit('Auto-layout', (d) => { d.graph.positions = autoLayout(d) }); setTimeout(() => flow.value?.fitView({ padding: 0.15, duration: 250 }), 50) },
    },
  ])
}
