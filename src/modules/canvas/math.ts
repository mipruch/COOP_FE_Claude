// Pure canvas math (no DOM / Vue): camera framing, layout, world-preserving grouping, content UVs.
// Units: scene metres; region size in px with 1000 px = 1 m. Region/group/display `pose.rot` is radians;
// Clip `transform` is in region px (pos), degrees (rot) and factors (scale), as the Details › Clip panel edits it.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Scaling, Transform } from '@/core/model'

export const PX = 1000 // px per metre

export interface Box2 { minX: number; minY: number; maxX: number; maxY: number }
/** orthographic front view: centre + visible world height */
export interface View2D { cx: number; cy: number; h: number }

/** frame a box in an orthographic view of `aspect` (w/h), leaving `pad` (fraction of the box) on each side */
export function fitOrtho(b: Box2, aspect: number, pad = 0.1): View2D {
  const w = Math.max(b.maxX - b.minX, 0.01), h = Math.max(b.maxY - b.minY, 0.01)
  return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, h: Math.max(h, w / aspect) * (1 + 2 * pad) }
}

/** distance at which a perspective camera (vertical `fovDeg`) sees a sphere of `radius` whole */
export function fitDistance(radius: number, fovDeg: number, aspect: number): number {
  const v = (fovDeg * Math.PI) / 180
  const hz = 2 * Math.atan(Math.tan(v / 2) * aspect)
  return radius / Math.sin(Math.min(v, hz) / 2)
}

/** zoom an ortho view by `factor` (<1 = in) keeping world point (wx, wy) under the cursor */
export function zoomAt(v: View2D, wx: number, wy: number, factor: number): View2D {
  return { cx: wx - (wx - v.cx) * factor, cy: wy - (wy - v.cy) * factor, h: v.h * factor }
}

/** x centre for a new item of width `w` placed right of `items` (centre x + width, metres) */
export function placeRightOf(items: { x: number; w: number }[], w: number, gap = 0.2): number {
  if (!items.length) return 0
  return Math.max(...items.map((i) => i.x + i.w / 2)) + gap + w / 2
}

export const unionBox = (bs: Box2[]): Box2 | null => bs.length
  ? { minX: Math.min(...bs.map((b) => b.minX)), minY: Math.min(...bs.map((b) => b.minY)), maxX: Math.max(...bs.map((b) => b.maxX)), maxY: Math.max(...bs.map((b) => b.maxY)) }
  : null
export const shiftBox = (b: Box2, dx: number, dy: number): Box2 => ({ minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy })

/** a snap guide line: `axis` 'x' = vertical line at x = `at` spanning y `from`..`to`; 'y' = horizontal */
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }
/**
 * Snap a moving rect: its edges and centre line up with the nearest edge / centre of `others` within `tol`
 * (independently per axis). Returns the correction and the guide lines to draw (y up, any unit).
 */
export function snapRect(r: Box2, others: Box2[], tol: number): { dx: number; dy: number; guides: Guide[] } {
  const xs = (b: Box2) => [b.minX, (b.minX + b.maxX) / 2, b.maxX], ys = (b: Box2) => [b.minY, (b.minY + b.maxY) / 2, b.maxY]
  const best = (key: (b: Box2) => number[]) => {
    let out: { d: number; at: number } | null = null
    for (const o of others) for (const at of key(o)) for (const v of key(r)) {
      const d = at - v
      if (Math.abs(d) <= tol && (!out || Math.abs(d) < Math.abs(out.d))) out = { d, at }
    }
    return out
  }
  const bx = best(xs), by = best(ys)
  const m = shiftBox(r, bx?.d ?? 0, by?.d ?? 0)
  const guides: Guide[] = []
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9
  if (bx) {
    const hit = others.filter((o) => xs(o).some((v) => near(v, bx.at)))
    guides.push({ axis: 'x', at: bx.at, from: Math.min(m.minY, ...hit.map((o) => o.minY)), to: Math.max(m.maxY, ...hit.map((o) => o.maxY)) })
  }
  if (by) {
    const hit = others.filter((o) => ys(o).some((v) => near(v, by.at)))
    guides.push({ axis: 'y', at: by.at, from: Math.min(m.minX, ...hit.map((o) => o.minX)), to: Math.max(m.maxX, ...hit.map((o) => o.maxX)) })
  }
  return { dx: bx?.d ?? 0, dy: by?.d ?? 0, guides }
}

// ---------- poses ----------
const tmpE = new Euler()
export function poseMatrix(p: Transform): Matrix4 {
  return new Matrix4().compose(
    new Vector3(p.pos.x, p.pos.y, p.pos.z),
    new Quaternion().setFromEuler(tmpE.set(p.rot.x, p.rot.y, p.rot.z)),
    new Vector3(p.scale.x, p.scale.y, p.scale.z),
  )
}
const r6 = (n: number) => Math.round(n * 1e6) / 1e6 || 0
export function matrixPose(m: Matrix4): Transform {
  const pos = new Vector3(), q = new Quaternion(), s = new Vector3()
  m.decompose(pos, q, s)
  const e = new Euler().setFromQuaternion(q)
  return { pos: { x: r6(pos.x), y: r6(pos.y), z: r6(pos.z) }, rot: { x: r6(e.x), y: r6(e.y), z: r6(e.z) }, scale: { x: r6(s.x), y: r6(s.y), z: r6(s.z) } }
}

/**
 * Group regions without moving them (UC6). `worlds` are the members' world poses.
 * The group sits at the members' centre (oriented like them when they agree). Members come back in
 * reading order (left→right, then top→bottom) for lists only: slices follow the real 2D layout (resolve.groupSlice).
 */
export function groupPoses(worlds: { id: string; pose: Transform }[]): { group: Transform; members: { id: string; pose: Transform }[] } {
  const c = new Vector3()
  for (const w of worlds) c.add(new Vector3(w.pose.pos.x, w.pose.pos.y, w.pose.pos.z))
  c.divideScalar(worlds.length || 1)
  // the group adopts the members' orientation only if they all share it (a wall of panels);
  // mixed orientations (e.g. a side-wall TV + a front panel) group unrotated, members keep theirs
  const r0 = worlds[0]?.pose.rot ?? { x: 0, y: 0, z: 0 }
  const same = worlds.every((w) => Math.abs(w.pose.rot.x - r0.x) < 1e-6 && Math.abs(w.pose.rot.y - r0.y) < 1e-6 && Math.abs(w.pose.rot.z - r0.z) < 1e-6)
  const rot = same ? r0 : { x: 0, y: 0, z: 0 }
  const group: Transform = { pos: { x: r6(c.x), y: r6(c.y), z: r6(c.z) }, rot: { ...rot }, scale: { x: 1, y: 1, z: 1 } }
  const inv = poseMatrix(group).invert()
  const members = worlds.map((w) => ({ id: w.id, pose: matrixPose(inv.clone().multiply(poseMatrix(w.pose))) }))
  members.sort((a, b) => a.pose.pos.x - b.pose.pos.x || b.pose.pos.y - a.pose.pos.y)
  return { group, members }
}

/** world pose of a group member (ungroup keeps it where it is) */
export const worldPose = (group: Transform, local: Transform) => matrixPose(poseMatrix(group).multiply(poseMatrix(local)))

// ---------- content placement ----------
/** media size (px) inside a frame for a scaling mode */
export function mediaSize(mode: Scaling, fw: number, fh: number, mw: number, mh: number): { w: number; h: number } {
  if (mode === 'stretch' || !mw || !mh) return { w: fw, h: fh }
  if (mode === 'original') return { w: mw, h: mh }
  const k = mode === 'fit' ? Math.min(fw / mw, fh / mh) : Math.max(fw / mw, fh / mh)
  return { w: mw * k, h: mh * k }
}

/** the part of the content frame a surface shows: u/v ranges in 0..1 (u from resolve.groupSlice) */
export interface Slice { u0: number; u1: number; v0: number; v1: number }
export const FULL: Slice = { u0: 0, u1: 1, v0: 0, v1: 1 }

/**
 * Affine map (row-major 2×3) from a surface's local UV (0..1, v up) to media UV.
 * Frame = content frame in px (the group when spanning), media = placed size in px, `t` = clip transform.
 * Media UV outside 0..1 is not covered (the shader discards it).
 */
export function uvMatrix(slice: Slice, fw: number, fh: number, m: { w: number; h: number }, t: Transform | null): number[] {
  const ax = (slice.u1 - slice.u0) * fw, bx = (slice.u0 - 0.5) * fw
  const ay = (slice.v1 - slice.v0) * fh, by = (slice.v0 - 0.5) * fh
  const tx = t?.pos.x ?? 0, ty = t?.pos.y ?? 0
  const rz = ((t?.rot.z ?? 0) * Math.PI) / 180
  const MW = m.w * (t?.scale.x ?? 1) || 1e-6, MH = m.h * (t?.scale.y ?? 1) || 1e-6
  const c = Math.cos(rz), s = Math.sin(rz)
  return [
    (c * ax) / MW, (s * ay) / MW, (c * (bx - tx) + s * (by - ty)) / MW + 0.5,
    (-s * ax) / MH, (c * ay) / MH, (-s * (bx - tx) + c * (by - ty)) / MH + 0.5,
  ]
}

/** centre of the content frame in the surface's local metres (for the Media-mode gizmo) */
export const frameCentre = (slice: Slice, fw: number, fh: number) => ({
  x: -(((slice.u0 + slice.u1) / 2 - 0.5) * fw) / PX,
  y: -(((slice.v0 + slice.v1) / 2 - 0.5) * fh) / PX,
})
