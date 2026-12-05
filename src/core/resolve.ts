// Pure "execution" of the project graph: what plays where, and what each output shows.
// No Vue / DOM here so it runs under `bun test` natively.
import type {
  Asset, AssetVersion, Clip, Id, PCStatus, Playlist, ProjectDoc, Region, SourceRef, Timeline, Transform, BlendMode,
} from './model'
import type { LeafFrame } from './place'

export const IMAGE_HOLD = 10 // default seconds for a still in a sequence
export const MAX_DEPTH = 8

// ---------- lookup helpers ----------
export const byId = <T extends { id: Id }>(arr: T[], id: Id | null | undefined) => (id ? arr.find((x) => x.id === id) : undefined)
export function currentVersion(a: Asset, n = a.currentVersion): AssetVersion | undefined {
  return a.versions.find((v) => v.n === n) ?? a.versions[a.versions.length - 1]
}

// ---------- durations ----------
export function assetDuration(a: Asset): number {
  const v = currentVersion(a)
  if (!v) return 0
  return a.kind === 'image' || !v.duration ? IMAGE_HOLD : v.duration
}

export function itemDuration(doc: ProjectDoc, item: { source: SourceRef; hold?: number }, stack: Id[] = []): number {
  if (item.hold != null) return item.hold
  return sourceDuration(doc, item.source, stack)
}

export function sourceDuration(doc: ProjectDoc, src: SourceRef, stack: Id[] = []): number {
  if (stack.includes(src.id) || stack.length > MAX_DEPTH) return 0
  if (src.kind === 'asset') {
    const a = byId(doc.assets, src.id)
    return a ? assetDuration(a) : 0
  }
  if (src.kind === 'playlist') {
    const p = byId(doc.playlists, src.id)
    return p ? p.items.reduce((s, it) => s + itemDuration(doc, it, [...stack, src.id]), 0) : 0
  }
  if (src.kind === 'region') {
    // a live output has no end: as long as what feeds it now (clip default length, loop marks)
    const next = [...stack, src.id]
    return Math.max(0, ...(regionFeeds(doc)[src.id] ?? []).map((f) => {
      if (f.via === 'feed') return sourceDuration(doc, f.source, next)
      const tl = byId(doc.timelines, f.timelineId)
      return tl ? timelineLength(tl) : 0
    }))
  }
  const t = byId(doc.timelines, src.id)
  return t ? timelineLength(t) : 0
}

export const clipLength = (c: Pick<Clip, 'in' | 'out' | 'speed'>) => Math.max(0, (c.out - c.in) / (c.speed || 1))
export const clipEnd = (c: Clip) => c.start + clipLength(c)
/** visible length: explicit duration, extended to fit the last clip */
export function timelineLength(t: Timeline): number {
  return Math.max(t.duration, ...t.clips.map(clipEnd), 0)
}

/** time inside the source for timeline time `t` (handles speed, loop and ping-pong) */
export function clipSourceTime(c: Clip, t: number, srcDur: number): number {
  const local = c.in + (t - c.start) * c.speed
  if (srcDur <= 0) return local
  if (c.mode === 'loop') return ((local % srcDur) + srcDur) % srcDur
  if (c.mode === 'pingpong') {
    const p = ((local % (2 * srcDur)) + 2 * srcDur) % (2 * srcDur)
    return p <= srcDur ? p : 2 * srcDur - p
  }
  return Math.min(local, srcDur) // once & hold: freeze on last frame
}

export function activeClipsAt(t: Timeline, time: number): Clip[] {
  return t.clips.filter((c) => time >= c.start && time < clipEnd(c))
}

/** playlist item playing at `time` (wraps when the playlist loops) */
export function playlistItemAt(doc: ProjectDoc, p: Playlist, time: number, stack: Id[] = []) {
  const durs = p.items.map((it) => itemDuration(doc, it, [...stack, p.id]))
  const total = durs.reduce((a, b) => a + b, 0)
  if (!total) return null
  let t = p.loop ? ((time % total) + total) % total : Math.min(time, total - 1e-6)
  for (let i = 0; i < p.items.length; i++) {
    if (t < durs[i]) return { index: i, item: p.items[i], local: t, duration: durs[i], total }
    t -= durs[i]
  }
  return null
}

// ---------- leaves: the flattened stack of media actually visible ----------
export interface Leaf {
  assetId: Id
  version: number
  /** seconds inside the asset */
  time: number
  opacity: number
  blend: BlendMode
  transform: Transform | null
  volume: number
  /** chain of clip ids from the outermost timeline down (for selection / highlighting) */
  path: Id[]
  missing: boolean
  /** nested frames between the region and the media (precomp clips, region sources), outermost first */
  frames?: LeafFrame[]
  /** transport driving this leaf when it differs from the region's own (a region source's feed) */
  transport?: string
  /** decoder slot shared with the region it comes from (a region source shows that region's very frames) */
  slot?: string
}

/**
 * Flatten `src` at time `t` into leaf media, bottom → top.
 * Nested timelines ignore their layers' own targets (precomp semantics).
 * A region source is live: it shows what the region shows now on its own transports (`clock`), not at `t`.
 */
export function resolveLeaves(doc: ProjectDoc, src: SourceRef, t: number, stack: Id[] = [], path: Id[] = [], clock?: ClockFn): Leaf[] {
  if (stack.includes(src.id) || stack.length > MAX_DEPTH) return []
  if (src.kind === 'asset') {
    const a = byId(doc.assets, src.id)
    if (!a) return [{ assetId: src.id, version: 0, time: t, opacity: 1, blend: 'normal', transform: null, volume: 1, path, missing: true }]
    const d = assetDuration(a)
    const time = a.kind === 'image' ? 0 : d ? Math.min(Math.max(t, 0), d) : t
    return [{ assetId: a.id, version: a.currentVersion, time, opacity: 1, blend: 'normal', transform: null, volume: 1, path, missing: false }]
  }
  if (src.kind === 'playlist') {
    const p = byId(doc.playlists, src.id)
    if (!p) return []
    const at = playlistItemAt(doc, p, t, stack)
    return at ? resolveLeaves(doc, at.item.source, at.local, [...stack, p.id], [...path, at.item.id], clock) : []
  }
  if (src.kind === 'region') {
    const r = byId(doc.regions, src.id)
    if (!r) return []
    const out: Leaf[] = []
    for (const f of regionFeeds(doc)[r.id] ?? []) {
      const sub = f.groupId ? groupSubFrame(doc, r, f.groupId) : null
      for (const leaf of feedLeaves(doc, r.id, f, clock ?? (() => t), [...stack, r.id], [])) {
        out.push({
          ...leaf,
          path: [...path, ...leaf.path],
          frames: [{ w: r.width, h: r.height, t: null, scaling: r.scaling }, ...(sub ? [sub] : []), ...(leaf.frames ?? [])],
          transport: leaf.transport ?? feedTransport(f, r.id),
          slot: leaf.slot ?? `${f.groupId ?? r.id}:${leaf.path.join('>') || leaf.assetId}`,
        })
      }
    }
    return out
  }
  const tl = byId(doc.timelines, src.id)
  return tl ? timelineLeaves(doc, tl, t, null, [...stack, tl.id], path, clock) : []
}

/** a grouped region's share of its group's content frame, as a frame inside the region (ponytail: member scale ignored) */
function groupSubFrame(doc: ProjectDoc, r: Region, groupId: Id): LeafFrame | null {
  const g = byId(doc.groups, groupId), fr = groupFrame(doc, groupId)
  const q = fr.rects.find((x) => x.regionId === r.id)
  if (!g || !q) return null
  const pos = { x: fr.width / 2 - (q.x + q.w / 2), y: q.y + q.h / 2 - fr.height / 2, z: 0 }
  return { w: fr.width, h: fr.height, fit: 'original', scaling: g.scaling, t: { pos, rot: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } } }
}

/** leaves of a timeline; `layerFilter` restricts to some layers (top-level routing) */
export function timelineLeaves(doc: ProjectDoc, tl: Timeline, t: number, layerFilter: ((layerId: Id) => boolean) | null, stack: Id[] = [tl.id], path: Id[] = [], clock?: ClockFn): Leaf[] {
  const out: Leaf[] = []
  // layers[0] is the top row → iterate bottom-up so later leaves draw on top
  for (let li = tl.layers.length - 1; li >= 0; li--) {
    const layer = tl.layers[li]
    if (!layer.visible || (layerFilter && !layerFilter(layer.id))) continue
    for (const c of tl.clips) {
      if (c.layerId !== layer.id || t < c.start || t >= clipEnd(c)) continue
      const st = clipSourceTime(c, t, sourceDuration(doc, c.source, stack))
      for (const leaf of resolveLeaves(doc, c.source, st, stack, [...path, c.id], clock)) {
        // the clip transform places its media; a precomp's (timeline / region) whole frame instead
        const fr = leaf.frames ?? []
        const place = c.source.kind === 'region' && fr.length ? { frames: [{ ...fr[0], t: c.transform }, ...fr.slice(1)] }
          : !leaf.transform && !fr.length ? { transform: c.transform }
          : { frames: [{ w: null, h: null, t: c.transform, scaling: null }, ...fr] }
        out.push({
          ...leaf,
          opacity: leaf.opacity * c.opacity * layer.opacity,
          blend: c.blend !== 'normal' ? c.blend : leaf.blend,
          ...place,
          volume: leaf.volume * c.volume * layer.volume,
        })
      }
    }
  }
  return out
}

/** true if putting `src` inside timeline `containerId` would create a cycle */
export function wouldCycle(doc: ProjectDoc, containerId: Id, src: SourceRef, seen: Id[] = []): boolean {
  if (src.kind === 'asset' || src.kind === 'region') return false // region loops: see regionLoops
  if (src.id === containerId) return true
  if (seen.includes(src.id)) return false
  const next = [...seen, src.id]
  if (src.kind === 'playlist') {
    const p = byId(doc.playlists, src.id)
    return !!p?.items.some((it) => wouldCycle(doc, containerId, it.source, next))
  }
  const t = byId(doc.timelines, src.id)
  return !!t?.clips.some((c) => wouldCycle(doc, containerId, c.source, next))
}

/** every asset id used (deep) by a source */
export function assetsOf(doc: ProjectDoc, src: SourceRef, seen: Id[] = []): Set<Id> {
  const s = new Set<Id>()
  if (src.kind === 'asset') return s.add(src.id)
  if (seen.includes(src.id)) return s
  const next = [...seen, src.id]
  for (const k of childSources(doc, src)) for (const a of assetsOf(doc, k, next)) s.add(a)
  return s
}

/** what a source is made of, one level down (a region: what feeds it) */
function childSources(doc: ProjectDoc, src: SourceRef, feeds?: Record<Id, RegionFeed[]>): SourceRef[] {
  if (src.kind === 'asset') return []
  if (src.kind === 'playlist') return byId(doc.playlists, src.id)?.items.map((i) => i.source) ?? []
  if (src.kind === 'timeline') return byId(doc.timelines, src.id)?.clips.map((c) => c.source) ?? []
  return regionContent(doc, (feeds ?? regionFeeds(doc))[src.id] ?? [])
}
/** sources a region's feeds put on it (direct feeds, clips on the layers routed to it) */
export function regionContent(doc: ProjectDoc, feeds: RegionFeed[]): SourceRef[] {
  return feeds.flatMap((f) => f.via === 'feed' ? [f.source] : byId(doc.timelines, f.timelineId)?.clips.filter((c) => f.layerIds.includes(c.layerId)).map((c) => c.source) ?? [])
}

/** regions whose output `src` shows (deep through precomps, not into those regions) */
function regionRefs(doc: ProjectDoc, src: SourceRef, out = new Set<Id>(), seen: Id[] = []): Set<Id> {
  if (src.kind === 'region') return out.add(src.id)
  if (seen.includes(src.id)) return out
  for (const k of childSources(doc, src)) regionRefs(doc, k, out, [...seen, src.id])
  return out
}

/** region → the regions whose output it shows (one level: region sources in what feeds it) */
export function regionDeps(doc: ProjectDoc, feeds = regionFeeds(doc)): Map<Id, Set<Id>> {
  return new Map(doc.regions.map((r) => {
    const s = new Set<Id>()
    for (const src of regionContent(doc, feeds[r.id] ?? [])) regionRefs(doc, src, s)
    return [r.id, s]
  }))
}

/** true if a clip of `src` on layer `layerId` of timeline `tlId` would make some region show its own output */
export function wouldLoopRegion(doc: ProjectDoc, tlId: Id, layerId: Id | null, src: SourceRef): boolean {
  if (src.kind !== 'region' && !regionRefs(doc, src).size) return false
  const probe = { id: '__probe', layerId: layerId ?? '', source: src } as Clip
  const next = { ...doc, timelines: doc.timelines.map((t) => (t.id === tlId ? { ...t, clips: [...t.clips, probe] } : t)) }
  const before = regionLoops(doc)
  return [...regionLoops(next)].some((r) => !before.has(r))
}

/** regions that end up showing their own output (a region source inside what feeds it): they render without it */
export function regionLoops(doc: ProjectDoc, deps = regionDeps(doc)): Set<Id> {
  const loops = new Set<Id>()
  for (const r of doc.regions) {
    const todo = [...(deps.get(r.id) ?? [])], seen = new Set<Id>()
    while (todo.length) {
      const x = todo.pop()!
      if (x === r.id) { loops.add(r.id); break }
      if (seen.has(x)) continue
      seen.add(x)
      todo.push(...(deps.get(x) ?? []))
    }
  }
  return loops
}

// ---------- routing: which content reaches which region ----------
export type RegionFeed =
  | { via: 'feed'; source: SourceRef; groupId?: Id } // direct (or via group feed)
  | { via: 'layer'; timelineId: Id; layerIds: Id[]; groupId?: Id } // layers of a top-level timeline

/** sources routed to each region. A region has one source owner (feed XOR layers), see ch. 6.2 */
export function regionFeeds(doc: ProjectDoc): Record<Id, RegionFeed[]> {
  const res: Record<Id, RegionFeed[]> = {}
  for (const r of doc.regions) res[r.id] = []
  for (const r of doc.regions) if (r.feed) res[r.id].push({ via: 'feed', source: r.feed })
  for (const g of doc.groups) {
    if (!g.feed) continue
    for (const rid of g.regionIds) res[rid]?.push({ via: 'feed', source: g.feed, groupId: g.id })
  }
  for (const tl of doc.timelines) {
    for (const layer of tl.layers) {
      if (!layer.target) continue
      const rids = layer.target.kind === 'region' ? [layer.target.id] : byId(doc.groups, layer.target.id)?.regionIds ?? []
      const groupId = layer.target.kind === 'group' ? layer.target.id : undefined
      for (const rid of rids) {
        const list = res[rid]
        if (!list) continue
        const ex = list.find((f) => f.via === 'layer' && f.timelineId === tl.id) as Extract<RegionFeed, { via: 'layer' }> | undefined
        if (ex) ex.layerIds.push(layer.id)
        else list.push({ via: 'layer', timelineId: tl.id, layerIds: [layer.id], groupId })
      }
    }
  }
  return res
}

export type ClockFn = (kind: 'timeline' | 'playlist' | 'asset' | 'region', id: Id) => number

/** transport (rt.play key) a feed of region `rid` runs on: its timeline / playlist, or the region's own loop for an asset */
export const feedTransport = (f: RegionFeed, rid: Id) =>
  f.via === 'layer' ? `timeline:${f.timelineId}` : f.source.kind === 'asset' || f.source.kind === 'region' ? `region:${f.groupId ?? rid}` : `${f.source.kind}:${f.source.id}`

/** leaves one feed puts on a region right now */
function feedLeaves(doc: ProjectDoc, regionId: Id, f: RegionFeed, clock: ClockFn, stack: Id[], path: Id[]): Leaf[] {
  if (f.via === 'feed') {
    const src = f.source
    const t = src.kind === 'asset' || src.kind === 'region' ? clock('region', f.groupId ?? regionId) : clock(src.kind, src.id)
    // a directly-fed asset loops on its region
    const d = src.kind === 'asset' ? sourceDuration(doc, src) : 0
    return resolveLeaves(doc, src, d ? t % d : t, stack, path, clock)
  }
  const tl = byId(doc.timelines, f.timelineId)
  return tl ? timelineLeaves(doc, tl, clock('timeline', tl.id), (lid) => f.layerIds.includes(lid), [...stack, tl.id], path, clock) : []
}

/** what a region shows right now: leaves + the horizontal slice when it is part of a spanning group */
export function regionStack(doc: ProjectDoc, regionId: Id, clock: ClockFn, feeds = regionFeeds(doc)): Leaf[] {
  return (feeds[regionId] ?? []).flatMap((f) => feedLeaves(doc, regionId, f, clock, [regionId], []))
}

// ---------- group geometry (UC6/7): members may sit anywhere in 2D, even overlapping (projection blending) ----------
export interface MemberRect { regionId: Id; x: number; y: number; w: number; h: number } // px, y down, relative to the frame
export interface GroupFrame { width: number; height: number; rects: MemberRect[] }
/** the group's content frame = bounding box of its members (group-local, 1000 px = 1 m, rotation ignored) */
export function groupFrame(doc: ProjectDoc, groupId: Id): GroupFrame {
  const g = byId(doc.groups, groupId)
  const rs = (g?.regionIds ?? []).map((id) => byId(doc.regions, id)).filter(Boolean) as Region[]
  if (!rs.length) return { width: 0, height: 0, rects: [] }
  const raw = rs.map((r) => {
    const w = r.width * Math.abs(r.pose.scale.x || 1), h = r.height * Math.abs(r.pose.scale.y || 1)
    return { regionId: r.id, x: r.pose.pos.x * 1000 - w / 2, y: -r.pose.pos.y * 1000 - h / 2, w, h }
  })
  const minX = Math.min(...raw.map((q) => q.x)), minY = Math.min(...raw.map((q) => q.y))
  const maxX = Math.max(...raw.map((q) => q.x + q.w)), maxY = Math.max(...raw.map((q) => q.y + q.h))
  const k = (n: number) => Math.round(n * 1000) / 1000 // metres → px rounding noise
  return {
    width: Math.round(maxX - minX), height: Math.round(maxY - minY),
    rects: raw.map((q) => ({ regionId: q.regionId, x: k(q.x - minX), y: k(q.y - minY), w: k(q.w), h: k(q.h) })),
  }
}
export const groupSize = (doc: ProjectDoc, groupId: Id) => { const f = groupFrame(doc, groupId); return { width: f.width, height: f.height } }

/** UV slice (0..1, v up) of a grouped region inside its group's frame: content spans the whole group (UC7) */
export function groupSlice(doc: ProjectDoc, regionId: Id): { u0: number; u1: number; v0: number; v1: number; groupId: Id } | null {
  const r = byId(doc.regions, regionId)
  if (!r?.groupId) return null
  const f = groupFrame(doc, r.groupId)
  const q = f.rects.find((x) => x.regionId === regionId)
  if (!q || !f.width || !f.height) return null
  return { u0: q.x / f.width, u1: (q.x + q.w) / f.width, v0: 1 - (q.y + q.h) / f.height, v1: 1 - q.y / f.height, groupId: r.groupId }
}

/** overlapping member pairs (blend zones), in frame px */
export function groupOverlaps(doc: ProjectDoc, groupId: Id): { a: Id; b: Id; x: number; y: number; w: number; h: number }[] {
  const { rects } = groupFrame(doc, groupId)
  const out: { a: Id; b: Id; x: number; y: number; w: number; h: number }[] = []
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const A = rects[i], B = rects[j]
    const x = Math.max(A.x, B.x), y = Math.max(A.y, B.y)
    const w = Math.min(A.x + A.w, B.x + B.w) - x, h = Math.min(A.y + A.h, B.y + B.h) - y
    if (w > 0.5 && h > 0.5) out.push({ a: A.regionId, b: B.regionId, x, y, w: Math.round(w), h: Math.round(h) })
  }
  return out
}

// ---------- signal: outputs → regions, LIVE flags, warnings, distribution needs ----------
export interface RegionSignal {
  outputs: { pcId: Id; outputId: Id; mappingId: Id }[]
  live: boolean
  hasContent: boolean
  warnings: string[]
  feeds: RegionFeed[]
  /** regions that show this region's output (it is used as a source there) */
  usedBy: Id[]
}
export interface Signal {
  regions: Record<Id, RegionSignal>
  /** outputId → region ids it shows */
  outputs: Record<Id, Id[]>
  /** assetId → pc ids that must hold the file */
  assetPCs: Record<Id, Id[]>
}

export function resolveSignal(doc: ProjectDoc, pcStatus: (pcId: Id) => PCStatus): Signal {
  const feeds = regionFeeds(doc)
  const regions: Record<Id, RegionSignal> = {}
  const outputs: Record<Id, Id[]> = {}
  const assetPCs: Record<Id, Set<Id>> = {}
  const deps = regionDeps(doc, feeds)
  const loops = regionLoops(doc, deps)
  const usedBy = (id: Id) => doc.regions.filter((w) => w.id !== id && deps.get(w.id)?.has(id)).map((w) => w.id)

  for (const m of doc.mappings) (outputs[m.outputId] ??= []).push(m.regionId)

  for (const r of doc.regions) {
    const maps = doc.mappings.filter((m) => m.regionId === r.id)
    const f = feeds[r.id] ?? []
    const warnings: string[] = []
    const online = maps.filter((m) => {
      const s = pcStatus(m.pcId)
      return s === 'online' || s === 'warning'
    })
    // a region used as a source (a virtual display) needs no output of its own
    const shownOn = usedBy(r.id)
    if (!maps.length && !shownOn.length) warnings.push('Not mapped to any output')
    if (loops.has(r.id)) warnings.push('Shows its own output (feedback loop) – that clip stays empty')
    for (const m of maps) {
      const pc = byId(doc.pcs, m.pcId)
      const o = pc?.outputs.find((x) => x.id === m.outputId)
      const s = pcStatus(m.pcId)
      if (s === 'offline' || s === 'booting') warnings.push(`${pc?.name ?? m.pcId} is ${s}`)
      if (o && (Math.round(o.width * m.crop.w) !== r.width || Math.round(o.height * m.crop.h) !== r.height))
        warnings.push(`${pc?.name} ${o.name} is ${Math.round(o.width * m.crop.w)}×${Math.round(o.height * m.crop.h)}, region is ${r.width}×${r.height}`)
    }
    if (f.length > 1 && f.some((x) => x.via === 'feed') && f.some((x) => x.via === 'layer')) warnings.push('Fed both directly and by a timeline layer')
    // which assets reach this region → its PCs need them
    const used = new Set<Id>()
    for (const src of regionContent(doc, f)) for (const a of assetsOf(doc, src)) used.add(a)
    for (const a of used) for (const m of maps) (assetPCs[a] ??= new Set()).add(m.pcId)
    regions[r.id] = { outputs: maps.map((m) => ({ pcId: m.pcId, outputId: m.outputId, mappingId: m.id })), live: online.length > 0 && f.length > 0, hasContent: f.length > 0, warnings, feeds: f, usedBy: shownOn }
  }
  return { regions, outputs, assetPCs: Object.fromEntries(Object.entries(assetPCs).map(([k, v]) => [k, [...v]])) }
}

// ---------- formatting ----------
export function fmtTime(sec: number, withFrames = false, fps = 25): string {
  const s = Math.max(0, sec)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = Math.floor(s % 60)
  const p = (n: number) => String(n).padStart(2, '0')
  const base = h ? `${p(h)}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`
  return withFrames ? `${p(h)}:${p(m)}:${p(ss)}:${p(Math.min(fps - 1, Math.floor((s % 1) * fps + 1e-6)))}` : base
}
/** SMPTE-style timecode HH:MM:SS:FF at `fps` */
export const fmtTC = (sec: number, fps = 25) => fmtTime(sec, true, fps)
/** parse "HH:MM:SS:FF", "MM:SS:FF", "SS:FF" or plain frames ("125") back to seconds; null if invalid */
export function parseTC(text: string, fps = 25): number | null {
  const t = text.trim()
  if (!/^\d+(:\d+){0,3}$/.test(t)) return null
  const parts = t.split(':').map(Number)
  if (parts.length === 1) return parts[0] / fps
  const ff = parts.pop()!, ss = parts.pop() ?? 0, mm = parts.pop() ?? 0, hh = parts.pop() ?? 0
  if (ff >= fps || ss >= 60 || mm >= 60) return null
  return hh * 3600 + mm * 60 + ss + ff / fps
}
export function fmtBytes(b: number): string {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)} GB`
  if (b >= 1024 ** 2) return `${Math.round(b / 1024 ** 2)} MB`
  return `${Math.round(b / 1024)} KB`
}
