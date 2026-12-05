// Pure timeline edits with NLE "overwrite" semantics: whatever lands on a layer trims the clip
// underneath. They mutate the timeline they get (call them inside `pj.commit`). No Vue / DOM,
// so they run under `bun test` (tests/unit/timeline.test.ts).
import type { Clip, Cue, Id, SourceRef, Timeline } from '@/core/model'
import { uid } from '@/core/model'
import { clipEnd, clipLength } from '@/core/resolve'

/** fallback frame rate (timelines carry their own `fps`) */
export const FPS = 25
export const FRAME = 1 / FPS
const EPS = 1e-6
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) // works on reactive proxies too
export const fpsOf = (tl?: Pick<Timeline, 'fps'>) => tl?.fps || FPS
export const roundFrame = (t: number, fps = FPS) => Math.round(t * fps) / fps

/** smallest delta that moves one of `values` onto one of `targets` within `threshold`, or null */
export function snap(values: number[], targets: number[], threshold: number): number | null {
  let best: number | null = null
  for (const v of values) for (const t of targets) {
    const d = t - v
    if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d
  }
  return best
}

/** snap targets of a timeline: 0, clip edges (except `exclude`), cues */
export function snapTargets(tl: Timeline, exclude: Id[] = []): number[] {
  const out = [0, ...tl.cues.map((q) => q.time)]
  for (const c of tl.clips) if (!exclude.includes(c.id)) out.push(c.start, clipEnd(c))
  return out
}

// keep the clip's other edge fixed while moving one edge to timeline time t
function setStartEdge(c: Clip, t: number) { c.in += (t - c.start) * c.speed; c.start = t }
function setEndEdge(c: Clip, t: number) { c.out = c.in + (t - c.start) * c.speed }

/** clips on the same layer under clip `id` are trimmed, split or removed. `keep` are never touched. */
export function resolveOverlap(tl: Timeline, id: Id, keep: Id[] = []) {
  const top = tl.clips.find((c) => c.id === id)
  if (!top) return
  const a = top.start, b = clipEnd(top)
  const remove: Id[] = []
  for (const c of [...tl.clips]) {
    if (c.id === id || keep.includes(c.id) || c.layerId !== top.layerId) continue
    const s = c.start, e = clipEnd(c)
    if (e <= a + EPS || s >= b - EPS) continue
    if (s >= a - EPS && e <= b + EPS) remove.push(c.id) // fully covered
    else if (s < a && e > b) { splitClip(tl, c.id, b); setEndEdge(c, a) } // top sits inside c
    else if (s < a) setEndEdge(c, a) // c's tail is covered
    else setStartEdge(c, b) // c's head is covered
  }
  if (remove.length) tl.clips = tl.clips.filter((c) => !remove.includes(c.id))
}

/** move clips by dt seconds and dLayer rows (clamped to the timeline), then overwrite what is below */
export function moveClips(tl: Timeline, ids: Id[], dt: number, dLayer = 0) {
  const moving = tl.clips.filter((c) => ids.includes(c.id))
  if (!moving.length) return
  dt = Math.max(dt, -Math.min(...moving.map((c) => c.start)))
  const idx = moving.map((c) => tl.layers.findIndex((l) => l.id === c.layerId))
  dLayer = clamp(dLayer, -Math.min(...idx), tl.layers.length - 1 - Math.max(...idx))
  moving.forEach((c, i) => { c.start += dt; c.layerId = tl.layers[idx[i] + dLayer]?.id ?? c.layerId })
  for (const c of moving) resolveOverlap(tl, c.id, ids)
}

/**
 * Trim one edge by dt seconds of timeline time. The in-point can't go below 0 of the source;
 * the out-point can't pass `maxOut` (source duration for once-mode clips, Infinity for loops / stills).
 */
export function trimClip(c: Clip, edge: 'in' | 'out', dt: number, maxOut = Infinity, fps = FPS) {
  if (edge === 'in') setStartEdge(c, clamp(c.start + dt, Math.max(0, c.start - c.in / c.speed), clipEnd(c) - 1 / fps))
  else setEndEdge(c, clamp(clipEnd(c) + dt, c.start + 1 / fps, c.start + (maxOut - c.in) / c.speed))
}

/** move an edge to timeline time t (Q / W) */
export const trimTo = (c: Clip, edge: 'in' | 'out', t: number, maxOut = Infinity, fps = FPS) =>
  trimClip(c, edge, t - (edge === 'in' ? c.start : clipEnd(c)), maxOut, fps)

/**
 * put another source into clip `id` (drop an asset on a clip): start, layer, speed, mode, transform and
 * compositing stay; it plays the new source from its start for the old length, shortened to `maxOut`
 * (the new source's length for once-mode media, Infinity for loops and stills). Never grows, so no overlap.
 */
export function replaceClipSource(tl: Timeline, id: Id, source: SourceRef, name: string, maxOut = Infinity): Clip | undefined {
  const c = tl.clips.find((x) => x.id === id)
  if (!c) return
  const len = c.out - c.in // source seconds: the old timeline length × speed
  Object.assign(c, { source: { ...source }, name, in: 0, out: Math.min(len, maxOut) })
  return c
}

/** split clip `id` at timeline time t; returns the id of the right half */
export function splitClip(tl: Timeline, id: Id, t: number, newId = uid('c')): Id | null {
  const i = tl.clips.findIndex((c) => c.id === id)
  const c = tl.clips[i]
  if (!c || t <= c.start + EPS || t >= clipEnd(c) - EPS) return null
  const right: Clip = { ...clone(c), id: newId }
  setStartEdge(right, t)
  setEndEdge(c, t)
  tl.clips.splice(i + 1, 0, right)
  return newId
}

/** delete clips and close the gaps they leave on their layers */
export function rippleDelete(tl: Timeline, ids: Id[]) {
  const gone = tl.clips.filter((c) => ids.includes(c.id)).sort((a, b) => b.start - a.start)
  tl.clips = tl.clips.filter((c) => !ids.includes(c.id))
  for (const g of gone) {
    const len = clipLength(g), end = g.start + len
    for (const c of tl.clips) if (c.layerId === g.layerId && c.start >= end - EPS) c.start -= len
  }
}

/** place a clip. `ripple` pushes later clips on its layer right (insert edit); otherwise it overwrites. */
export function insertClip(tl: Timeline, clip: Clip, ripple = false) {
  if (ripple) {
    const len = clipLength(clip)
    // a clip cut by the insert point is split so its tail moves along
    for (const c of [...tl.clips]) if (c.layerId === clip.layerId && c.start < clip.start - EPS && clipEnd(c) > clip.start + EPS) splitClip(tl, c.id, clip.start)
    for (const c of tl.clips) if (c.layerId === clip.layerId && c.start >= clip.start - EPS) c.start += len
  }
  tl.clips.push(clip)
  resolveOverlap(tl, clip.id)
}

/** paste copies so the earliest starts at t; layers that don't exist here fall back to `fallbackLayer` */
export function pasteClips(tl: Timeline, clips: Clip[], t: number, fallbackLayer: Id): Id[] {
  if (!clips.length) return []
  const t0 = Math.min(...clips.map((c) => c.start))
  const copies = clips.map((c) => ({
    ...clone(c), id: uid('c'), start: c.start - t0 + t,
    layerId: tl.layers.some((l) => l.id === c.layerId) ? c.layerId : fallbackLayer,
  }))
  const ids = copies.map((c) => c.id)
  for (const c of copies) { tl.clips.push(c); resolveOverlap(tl, c.id, ids) }
  return ids
}

export function reorderLayer(tl: Timeline, id: Id, to: number) {
  const from = tl.layers.findIndex((l) => l.id === id)
  if (from < 0) return
  const [l] = tl.layers.splice(from, 1)
  tl.layers.splice(clamp(to > from ? to - 1 : to, 0, tl.layers.length), 0, l)
}

/** clips intersecting the time range [t0, t1] on layer rows [r0, r1] (marquee) */
export function clipsInRange(tl: Timeline, t0: number, t1: number, r0: number, r1: number): Id[] {
  const rows = tl.layers.slice(Math.max(0, r0), r1 + 1).map((l) => l.id)
  return tl.clips.filter((c) => rows.includes(c.layerId) && clipEnd(c) > t0 && c.start < t1).map((c) => c.id)
}

export const cueAfter = (tl: Timeline, t: number): Cue | undefined =>
  [...tl.cues].sort((a, b) => a.time - b.time).find((q) => q.time > t + EPS)
export const cueBefore = (tl: Timeline, t: number): Cue | undefined =>
  [...tl.cues].sort((a, b) => b.time - a.time).find((q) => q.time < t - EPS)

/** cues the playhead passed going forward from `prev` to `now` (cue actions). Seeks (> 1 s) don't count. */
export const cuesCrossed = (tl: Timeline, prev: number, now: number): Cue[] =>
  now > prev && now - prev < 1 ? tl.cues.filter((q) => q.time > prev && q.time <= now) : []

/** ruler: seconds between labelled ticks so labels are at least `minPx` apart; below 1 s, whole frames that divide a second */
export function tickStep(pps: number, minPx = 90, fps = FPS): number {
  const frames = Array.from({ length: fps - 1 }, (_, i) => i + 1).filter((k) => fps % k === 0).map((k) => k / fps)
  const steps = [...frames, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
  return steps.find((s) => s * pps >= minPx) ?? 3600
}
