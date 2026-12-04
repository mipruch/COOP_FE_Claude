// Canvas document operations. Pure (doc in, doc mutated) so they run inside `pj.commit` and under bun:test.
import type { Id, ProjectDoc, SourceRef, Transform } from '@/core/model'
import { identity, uid, vec3 } from '@/core/model'
import { byId, sourceDuration, IMAGE_HOLD } from '@/core/resolve'
import { setLayerTarget, sourceName, type RouteChange } from '@/core/entities'
import { insertClip } from '@/modules/timeline/ops'
import { groupPoses, placeRightOf, PX, worldPose } from './math'

const W = 1920, H = 1080
const EYE = 1.6 // default centre height of a new surface (m)

/** world pose of a region (group pose ∘ local pose when grouped) */
export function regionWorld(doc: ProjectDoc, id: Id): Transform | null {
  const r = byId(doc.regions, id)
  if (!r) return null
  const g = r.groupId ? byId(doc.groups, r.groupId) : undefined
  return g ? worldPose(g.pose, r.pose) : r.pose
}

/** top-level items as {x, w} (metres, rotation ignored like the Front 2D board) */
function topLevel(doc: ProjectDoc) {
  const items = doc.regions.filter((r) => !r.groupId).map((r) => ({ x: r.pose.pos.x, w: (r.width / PX) * r.pose.scale.x }))
  for (const g of doc.groups) {
    const ms = g.regionIds.map((id) => byId(doc.regions, id)).filter((r) => !!r)
    if (!ms.length) { items.push({ x: g.pose.pos.x, w: 0 }); continue }
    const lo = Math.min(...ms.map((m) => m.pose.pos.x - m.width / PX / 2)), hi = Math.max(...ms.map((m) => m.pose.pos.x + m.width / PX / 2))
    items.push({ x: g.pose.pos.x + (lo + hi) / 2, w: hi - lo })
  }
  return items
}

const nextName = (names: string[], base: string) => {
  let n = 1
  while (names.includes(`${base} ${n}`)) n++
  return `${base} ${n}`
}

/** a new 1920×1080 region right of everything (or appended to the right end of `groupId`) */
export function addRegion(doc: ProjectDoc, groupId?: Id | null): Id {
  const id = uid('r')
  const g = groupId ? byId(doc.groups, groupId) : undefined
  const pose = identity()
  if (g) {
    const ms = g.regionIds.map((rid) => byId(doc.regions, rid)).filter((r) => !!r)
    pose.pos.x = placeRightOf(ms.map((m) => ({ x: m.pose.pos.x, w: m.width / PX })), W / PX, 0)
    g.regionIds.push(id)
  } else {
    pose.pos = vec3(placeRightOf(topLevel(doc), W / PX), EYE, 0)
  }
  doc.regions.push({ id, name: nextName(doc.regions.map((r) => r.name), 'Region'), width: W, height: H, groupId: g?.id ?? null, feed: null, scaling: 'fill', pose })
  return id
}

/** a new unassigned display (TV) on the board */
export function addDisplay(doc: ProjectDoc): Id {
  const id = uid('d')
  const x = placeRightOf([...topLevel(doc), ...doc.displays.map((d) => ({ x: d.pose.pos.x, w: d.width / PX }))], W / PX)
  doc.displays.push({ id, name: nextName(doc.displays.map((d) => d.name), 'Display'), kind: 'tv', folderId: null, width: W, height: H, pcId: null, outputId: null, pose: { ...identity(), pos: vec3(x, EYE, -0.05) } })
  return id
}

/** group regions into a new RegionGroup without moving them on screen (UC6). Returns the group id. */
export function groupRegions(doc: ProjectDoc, ids: Id[]): Id | null {
  const worlds = ids.map((id) => ({ id, pose: regionWorld(doc, id) })).filter((w): w is { id: Id; pose: Transform } => !!w.pose)
  if (worlds.length < 1) return null
  const { group, members } = groupPoses(worlds)
  // leave previous groups (drop them when emptied)
  const left = doc.groups.filter((g) => g.regionIds.some((r) => ids.includes(r))).map((g) => g.id)
  for (const g of doc.groups) g.regionIds = g.regionIds.filter((r) => !ids.includes(r))
  doc.groups = doc.groups.filter((g) => g.regionIds.length || !left.includes(g.id))
  const gid = uid('g')
  doc.groups.push({ id: gid, name: nextName(doc.groups.map((g) => g.name), 'Group'), regionIds: members.map((m) => m.id), feed: null, scaling: 'fill', pose: group })
  for (const m of members) { const r = byId(doc.regions, m.id)!; r.pose = m.pose; r.groupId = gid }
  return gid
}

/** dissolve a group; members keep their world placement. Layers that targeted the group lose that target. */
export function ungroup(doc: ProjectDoc, groupId: Id): Id[] {
  const g = byId(doc.groups, groupId)
  if (!g) return []
  for (const rid of g.regionIds) {
    const r = byId(doc.regions, rid)
    if (!r) continue
    r.pose = worldPose(g.pose, r.pose)
    r.groupId = null
  }
  for (const t of doc.timelines) for (const l of t.layers) if (l.target?.kind === 'group' && l.target.id === groupId) l.target = null
  doc.groups = doc.groups.filter((x) => x.id !== groupId)
  return g.regionIds
}

/**
 * Drop-to-assign, "timeline" variant: put `source` on the layer of timeline `tlId` that targets `target`
 * (a new top layer when none does) as a clip starting at `at`.
 */
export function addToTargetLayer(doc: ProjectDoc, tlId: Id, target: { kind: 'region' | 'group'; id: Id }, source: SourceRef, at: number):
  { clipId: Id; layerId: Id; created: boolean } & RouteChange {
  const tl = byId(doc.timelines, tlId)
  if (!tl) throw new Error(`no timeline ${tlId}`)
  let layer = tl.layers.find((l) => l.target?.kind === target.kind && l.target.id === target.id)
  const created = !layer
  let replaced: string[] = []
  if (!layer) {
    const name = (target.kind === 'region' ? byId(doc.regions, target.id) : byId(doc.groups, target.id))?.name ?? 'Layer'
    layer = { id: uid('l'), name, color: '#2EC4A6', target: null, opacity: 1, volume: 1, visible: true, locked: false }
    tl.layers.unshift(layer)
    replaced = setLayerTarget(doc, tlId, layer.id, target).replaced
  }
  const len = sourceDuration(doc, source) || IMAGE_HOLD
  const clip = { id: uid('c'), layerId: layer.id, name: sourceName(doc, source), source, start: Math.max(0, at), in: 0, out: len, speed: 1, mode: 'once' as const, transform: identity(), opacity: 1, blend: 'normal' as const, volume: 1 }
  insertClip(tl, clip)
  return { clipId: clip.id, layerId: layer.id, created, replaced }
}
