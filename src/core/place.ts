// Pure 2D placement of a leaf's media inside its region's content frame (no DOM / three), shared by the Canvas
// engine and the Mapping thumbnails. Units: px, y up, origin at the frame centre. Clip `transform` is px (pos),
// degrees (rot.z) and factors (scale), as Details › Clip edits it.
import type { Scaling, Transform } from './model'

/** row-major 2×3 affine: x' = a·x + b·y + c, y' = d·x + e·y + f */
export type Aff = [number, number, number, number, number, number]

/** a nested content frame between a region and its media (a precomp clip, a region used as a source) */
export interface LeafFrame {
  /** frame size in px; null = the parent frame's size (a timeline / playlist precomp) */
  w: number | null
  h: number | null
  /** transform of the clip that placed this frame in its parent */
  t: Transform | null
  /** how this frame's own content is fitted into it; null = like the parent */
  scaling: Scaling | null
  /** how this frame is fitted into its parent; null = the parent's scaling */
  fit?: Scaling | null
}

export const mul = (A: Aff, B: Aff): Aff => [
  A[0] * B[0] + A[1] * B[3], A[0] * B[1] + A[1] * B[4], A[0] * B[2] + A[1] * B[5] + A[2],
  A[3] * B[0] + A[4] * B[3], A[3] * B[1] + A[4] * B[4], A[3] * B[2] + A[4] * B[5] + A[5],
]
export function inv(A: Aff): Aff {
  const det = A[0] * A[4] - A[1] * A[3] || 1e-12
  const a = A[4] / det, b = -A[1] / det, d = -A[3] / det, e = A[0] / det
  return [a, b, -(a * A[2] + b * A[5]), d, e, -(d * A[2] + e * A[5])]
}
export const apply = (A: Aff, x: number, y: number) => ({ x: A[0] * x + A[1] * y + A[2], y: A[3] * x + A[4] * y + A[5] })
/** unit square (0..1, v up) → a w×h box centred on the origin */
export const unitBox = (w: number, h: number): Aff => [w, 0, -w / 2, 0, h, -h / 2]

/** media size (px) inside a frame for a scaling mode */
export function mediaSize(mode: Scaling, fw: number, fh: number, mw: number, mh: number): { w: number; h: number } {
  if (mode === 'stretch' || !mw || !mh) return { w: fw, h: fh }
  if (mode === 'original') return { w: mw, h: mh }
  const k = mode === 'fit' ? Math.min(fw / mw, fh / mh) : Math.max(fw / mw, fh / mh)
  return { w: mw * k, h: mh * k }
}

/** a bw×bh box (centred) placed in a fw×fh frame (centred): fitted by `mode`, then the clip transform */
export function placeBox(mode: Scaling, fw: number, fh: number, bw: number, bh: number, t: Transform | null): Aff {
  const m = mediaSize(mode, fw, fh, bw, bh)
  const sx = ((m.w / (bw || 1)) * (t?.scale.x ?? 1)) || 1e-6, sy = ((m.h / (bh || 1)) * (t?.scale.y ?? 1)) || 1e-6
  const r = ((t?.rot.z ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r)
  return [c * sx, -s * sy, t?.pos.x ?? 0, s * sx, c * sy, t?.pos.y ?? 0]
}

export interface Placement {
  /** media UV (0..1, v up) → frame px */
  media: Aff
  /** each nested frame's UV → frame px, outermost first: content outside them is cut off */
  clips: Aff[]
}

/** where a leaf's media lands in a fw×fh content frame fitted with `scaling`, through its nested frames */
export function placeLeaf(scaling: Scaling, fw: number, fh: number, leaf: { transform: Transform | null; frames?: LeafFrame[] }, mw: number, mh: number): Placement {
  let A: Aff = [1, 0, 0, 0, 1, 0]
  let w = fw, h = fh, s = scaling
  const clips: Aff[] = []
  for (const f of leaf.frames ?? []) {
    const nw = f.w ?? w, nh = f.h ?? h
    A = mul(A, placeBox(f.fit ?? s, w, h, nw, nh, f.t))
    clips.push(mul(A, unitBox(nw, nh)))
    w = nw; h = nh; s = f.scaling ?? s
  }
  return { media: mul(mul(A, placeBox(s, w, h, mw, mh, leaf.transform)), unitBox(mw, mh)), clips }
}

/** surface UV (0..1, v up) of a slice of the frame → frame px */
export const sliceAff = (sl: { u0: number; u1: number; v0: number; v1: number }, fw: number, fh: number): Aff =>
  [(sl.u1 - sl.u0) * fw, 0, (sl.u0 - 0.5) * fw, 0, (sl.v1 - sl.v0) * fh, (sl.v0 - 0.5) * fh]
