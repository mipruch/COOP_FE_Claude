// Pure mapping-graph helpers: the store (ProjectDoc) is authoritative, Vue Flow nodes/edges are derived here.
import type { Edge, Node } from '@vue-flow/core'
import type { EntityRef, Id, PCStatus, ProjectDoc, Rect, Scaling, Transform } from '@/core/model'
import { byId, groupSize, groupSlice, regionFeeds } from '@/core/resolve'
import { sourceName } from '@/core/entities'
import { mediaSize } from '@/modules/canvas/math'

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

// rough node heights (must match the node components closely enough for stacking); thumbnails follow the resolution
const outH = (o: { width: number; height: number }) => 26 + thumbSize(o.width, o.height, 138, 104).h
const groupH = (doc: ProjectDoc, gid: Id, members: number) => { const s = groupSize(doc, gid); return 100 + (members ? thumbSize(s.width, s.height, 206, 150).h : 40) + members * 38 }
const regionH = (r: { width: number; height: number }) => 84 + thumbSize(r.width, r.height, 136, 136).h

/** column layout: PCs left, regions/groups right ordered by the average height of the PCs feeding them */
export function autoLayout(doc: ProjectDoc): Record<string, Pos> {
  const pos: Record<string, Pos> = {}
  const portY: Record<Id, number> = {}
  let y = 20
  for (const pc of graphPCs(doc)) {
    pos[`pc:${pc.id}`] = { x: PC_X, y }
    let oy = y + 62
    for (const o of pc.outputs) { portY[o.id] = oy; oy += outH(o) }
    y = oy + 30
  }
  const targets = [
    ...doc.groups.map((g) => ({ id: `group:${g.id}`, regions: g.regionIds, h: groupH(doc, g.id, g.regionIds.length) })),
    ...doc.regions.filter((r) => !r.groupId || !byId(doc.groups, r.groupId)).map((r) => ({ id: `region:${r.id}`, regions: [r.id], h: regionH(r) })),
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

/** mapping-side warning: the region hangs (partly) outside its output's frame (Region Selection lets it) */
export function outsideOf(doc: ProjectDoc, m: ProjectDoc['mappings'][number]): string | undefined {
  const c = m.crop, e = 1e-6
  if (c.x >= -e && c.y >= -e && c.x + c.w <= 1 + e && c.y + c.h <= 1 + e) return
  const o = byId(doc.pcs, m.pcId)?.outputs.find((x) => x.id === m.outputId)
  const none = c.x >= 1 || c.y >= 1 || c.x + c.w <= 0 || c.y + c.h <= 0
  return `${none ? 'Outside' : 'Partly outside'} ${o?.name ?? 'the output'}${none ? ' – not visible' : ''}`
}

// ---------- thumbnails ----------
/** thumbnail size with the aspect ratio of a w×h resolution, fitted into maxW×maxH (wide = full width) */
export function thumbSize(w: number, h: number, maxW: number, maxH: number) {
  const W = w || 16, H = h || 9, k = Math.min(maxW / W, maxH / H)
  return { w: Math.max(4, Math.round(W * k)), h: Math.max(4, Math.round(H * k)) }
}

/**
 * Where a leaf's media sits in its content frame (fw×fh px, y down), drawn like the Canvas (canvas/math uvMatrix):
 * placed by the scaling mode, then moved by the clip transform (pos px with y up, rot degrees CCW, scale).
 * Returns the centre, the size and the canvas-2D rotation (radians, clockwise).
 */
export function leafRect(scaling: Scaling, fw: number, fh: number, mw: number, mh: number, t: Transform | null) {
  const m = mediaSize(scaling, fw, fh, mw, mh)
  return {
    cx: fw / 2 + (t?.pos.x ?? 0), cy: fh / 2 - (t?.pos.y ?? 0),
    w: m.w * (t?.scale.x ?? 1), h: m.h * (t?.scale.y ?? 1), rot: -((t?.rot.z ?? 0) * Math.PI) / 180,
  }
}

/** LiveThumb layers drawing a whole group: each member at its place in the group frame (rect y down) */
export const groupLayers = (doc: ProjectDoc, gid: Id) => (byId(doc.groups, gid)?.regionIds ?? []).map((rid) => {
  const s = groupSlice(doc, rid)
  return { regionId: rid, rect: s ? { x: s.u0, y: 1 - s.v1, w: s.u1 - s.u0, h: s.v1 - s.v0 } : { x: 0, y: 0, w: 1, h: 1 } }
})

// ---------- feed description (Regions & Feeds) ----------
const layerText = (doc: ProjectDoc, tlId: Id, layerIds: Id[]) => {
  const tl = byId(doc.timelines, tlId)
  return `${tl?.name ?? 'Timeline'} · ${layerIds.map((l) => byId(tl?.layers ?? [], l)?.name).join(', ')}`
}
/** what feeds a region or group: "via Stěna", "Main Show · Overlay", "Lobby Loop" or "" */
export function feedText(doc: ProjectDoc, ref: { kind: 'region' | 'group'; id: Id }): string {
  if (ref.kind === 'group') {
    const g = byId(doc.groups, ref.id)
    if (g?.feed) return sourceName(doc, g.feed)
    const byTl = new Map<Id, Id[]>()
    for (const tl of doc.timelines) for (const l of tl.layers) if (l.target?.kind === 'group' && l.target.id === ref.id) byTl.set(tl.id, [...(byTl.get(tl.id) ?? []), l.id])
    return [...byTl].map(([t, ls]) => layerText(doc, t, ls)).join(', ')
  }
  const via = (gid?: Id) => `via ${byId(doc.groups, gid)?.name ?? 'group'}`
  return [...new Set((regionFeeds(doc)[ref.id] ?? []).map((f) => (f.groupId ? via(f.groupId) : f.via === 'feed' ? sourceName(doc, f.source) : layerText(doc, f.timelineId, f.layerIds))))].join(', ')
}

// ---------- crop rectangle editing (Region Selection) ----------
// The crop may hang outside the output (0..1): what falls outside is simply not shown. Only a minimum size is kept.
export type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const SNAPS = [0, 1 / 3, 1 / 2, 2 / 3, 1]
export const MIN_CROP = 0.02
export const snap = (v: number, tol = 0.015) => SNAPS.find((s) => Math.abs(v - s) < tol) ?? v

/** new crop after dragging `h` by (dx, dy) (normalised). Edges snap to 0, ⅓, ½, ⅔, 1; `keepAspect` keeps w:h. */
export function dragCrop(r0: Rect, h: CropHandle, dx: number, dy: number, keepAspect = false, tol = 0.015): Rect {
  if (h === 'move') {
    let x = r0.x + dx, y = r0.y + dy
    x = snap(x, tol) !== x ? snap(x, tol) : snap(x + r0.w, tol) - r0.w
    y = snap(y, tol) !== y ? snap(y, tol) : snap(y + r0.h, tol) - r0.h
    return { x, y, w: r0.w, h: r0.h }
  }
  let x0 = r0.x, y0 = r0.y, x1 = r0.x + r0.w, y1 = r0.y + r0.h
  if (h.includes('w')) x0 = snap(Math.min(x0 + dx, x1 - MIN_CROP), tol)
  if (h.includes('e')) x1 = snap(Math.max(x1 + dx, x0 + MIN_CROP), tol)
  if (h.includes('n')) y0 = snap(Math.min(y0 + dy, y1 - MIN_CROP), tol)
  if (h.includes('s')) y1 = snap(Math.max(y1 + dy, y0 + MIN_CROP), tol)
  if (keepAspect && r0.h > 0) {
    const ratio = r0.w / r0.h
    if (h === 'n' || h === 's') { const w = (y1 - y0) * ratio; x1 = x0 + w }
    else {
      const hh = (x1 - x0) / ratio
      if (h.includes('n')) y0 = y1 - hh; else y1 = y0 + hh
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
