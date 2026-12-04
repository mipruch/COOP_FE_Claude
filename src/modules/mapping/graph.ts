// Pure mapping-graph helpers: the store (ProjectDoc) is authoritative, Vue Flow nodes/edges are derived here.
import type { Edge, Node } from '@vue-flow/core'
import type { EntityRef, Id, PCStatus, ProjectDoc } from '@/core/model'
import { byId } from '@/core/resolve'

export type GraphKind = 'pc' | 'region' | 'group'
export type Pos = { x: number; y: number }
export const PC_X = 40
export const TARGET_X = 430

/** PCs shown in the graph: placed explicitly (seed / dropped from the PCs pane) or mapped */
export const graphPCs = (doc: ProjectDoc) => doc.pcs.filter((pc) => doc.graph.positions[`pc:${pc.id}`] || doc.mappings.some((m) => m.pcId === pc.id))
/** node that shows a region: its group when grouped, else the region itself */
export function targetNode(doc: ProjectDoc, regionId: Id): string {
  const r = byId(doc.regions, regionId)
  return r?.groupId && byId(doc.groups, r.groupId) ? `group:${r.groupId}` : `region:${regionId}`
}
export function refOfNode(nodeId: string): EntityRef {
  const i = nodeId.indexOf(':')
  return { kind: nodeId.slice(0, i) as GraphKind, id: nodeId.slice(i + 1) }
}

// rough node heights (must match the node components closely enough for stacking)
const pcH = (outputs: number) => 62 + outputs * 104
const groupH = (members: number) => 140 + members * 38
const REGION_H = 160

/** column layout: PCs left, regions/groups right ordered by the average height of the PCs feeding them */
export function autoLayout(doc: ProjectDoc): Record<string, Pos> {
  const pos: Record<string, Pos> = {}
  const portY: Record<Id, number> = {}
  let y = 20
  for (const pc of graphPCs(doc)) {
    pos[`pc:${pc.id}`] = { x: PC_X, y }
    pc.outputs.forEach((o, i) => (portY[o.id] = y + 62 + i * 104))
    y += pcH(pc.outputs.length) + 30
  }
  const targets = [
    ...doc.groups.map((g) => ({ id: `group:${g.id}`, regions: g.regionIds, h: groupH(g.regionIds.length) })),
    ...doc.regions.filter((r) => !r.groupId || !byId(doc.groups, r.groupId)).map((r) => ({ id: `region:${r.id}`, regions: [r.id], h: REGION_H })),
  ]
  const bary = (regions: Id[]) => {
    const ys = doc.mappings.filter((m) => regions.includes(m.regionId)).map((m) => portY[m.outputId]).filter((v) => v != null)
    return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Infinity
  }
  y = 20
  for (const t of targets.map((t) => ({ ...t, b: bary(t.regions) })).sort((a, b) => a.b - b.b)) {
    pos[t.id] = { x: TARGET_X, y }
    y += t.h + 40
  }
  return pos
}

export function buildNodes(doc: ProjectDoc): Node[] {
  const auto = autoLayout(doc)
  const at = (id: string) => doc.graph.positions[id] ?? auto[id] ?? { x: 0, y: 0 }
  const node = (kind: GraphKind, id: Id): Node => ({ id: `${kind}:${id}`, type: kind, position: { ...at(`${kind}:${id}`) }, data: { id }, domAttributes: { 'data-testid': `node-${id}` } as never })
  return [
    ...graphPCs(doc).map((pc) => node('pc', pc.id)),
    ...doc.groups.map((g) => node('group', g.id)),
    ...doc.regions.filter((r) => !r.groupId || !byId(doc.groups, r.groupId)).map((r) => node('region', r.id)),
  ]
}

export interface EdgeData { pcId: Id; regionId: Id; offline: boolean; mismatch?: string }
/** resolution check of one mapping: the cropped output size must equal the region size */
export function mismatchOf(doc: ProjectDoc, m: ProjectDoc['mappings'][number]): string | undefined {
  const o = byId(doc.pcs, m.pcId)?.outputs.find((x) => x.id === m.outputId)
  const r = byId(doc.regions, m.regionId)
  if (!o || !r) return
  const w = Math.round(o.width * m.crop.w), h = Math.round(o.height * m.crop.h)
  return w !== r.width || h !== r.height ? `Resolution mismatch: output area is ${w}×${h}, region is ${r.width}×${r.height} – content will be scaled` : undefined
}

export function buildEdges(doc: ProjectDoc, status: (pcId: Id) => PCStatus): Edge<EdgeData>[] {
  return doc.mappings.filter((m) => byId(doc.regions, m.regionId) && byId(doc.pcs, m.pcId)).map((m) => {
    const s = status(m.pcId)
    return {
      id: m.id, type: 'mapping', source: `pc:${m.pcId}`, sourceHandle: m.outputId, target: targetNode(doc, m.regionId), targetHandle: m.regionId,
      updatable: true, data: { pcId: m.pcId, regionId: m.regionId, offline: s === 'offline' || s === 'booting', mismatch: mismatchOf(doc, m) },
      domAttributes: { 'data-testid': `edge-${m.id}` } as never,
    }
  })
}

export interface Conn { source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null }
/** only output → region, no duplicate output→region pair (`ignore` = mapping being re-wired) */
export function canConnect(doc: ProjectDoc, c: Conn, ignore?: Id): boolean {
  if (!c.source.startsWith('pc:') || !c.sourceHandle || !c.targetHandle) return false
  const pc = byId(doc.pcs, c.source.slice(3))
  if (!pc?.outputs.some((o) => o.id === c.sourceHandle)) return false
  if (!byId(doc.regions, c.targetHandle) || targetNode(doc, c.targetHandle) !== c.target) return false
  return !doc.mappings.some((m) => m.id !== ignore && m.outputId === c.sourceHandle && m.regionId === c.targetHandle)
}

/** nodes + edges on the signal path of a selected object (PC → regions → group), or null */
export function signalPath(doc: ProjectDoc, ref: EntityRef | null): { nodes: Set<string>; edges: Set<string> } | null {
  if (!ref) return null
  let pred: ((m: ProjectDoc['mappings'][number]) => boolean) | null = null
  const nodes = new Set<string>()
  if (ref.kind === 'pc') { pred = (m) => m.pcId === ref.id; nodes.add(`pc:${ref.id}`) }
  else if (ref.kind === 'output') { pred = (m) => m.outputId === ref.id; const pc = doc.pcs.find((p) => p.outputs.some((o) => o.id === ref.id)); if (pc) nodes.add(`pc:${pc.id}`) }
  else if (ref.kind === 'region') { pred = (m) => m.regionId === ref.id; nodes.add(targetNode(doc, ref.id)) }
  else if (ref.kind === 'group') { const g = byId(doc.groups, ref.id); pred = (m) => !!g?.regionIds.includes(m.regionId); nodes.add(`group:${ref.id}`) }
  else if (ref.kind === 'mapping') pred = (m) => m.id === ref.id
  if (!pred) return null
  const edges = new Set<string>()
  for (const m of doc.mappings.filter(pred)) { edges.add(m.id); nodes.add(`pc:${m.pcId}`); nodes.add(targetNode(doc, m.regionId)) }
  return { nodes, edges }
}
