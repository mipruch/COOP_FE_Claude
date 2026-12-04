// UF2 / UC5: switching an asset to a version of a different length. Pure (bun-testable).
// "shift": clips that played the asset to its end take the new length and every later clip on
// the same layer ripples by the difference. "keep": nothing else moves; the clip is trimmed,
// or extended up to the next clip on its layer.
import type { Asset, AssetVersion, Clip, Id, ProjectDoc } from '@/core/model'
import { byId, clipEnd, clipLength, currentVersion } from '@/core/resolve'

export type RippleMode = 'shift' | 'keep'
const EPS = 1e-3

/** clips whose length depends on the asset's duration: once-mode clips that play it to the end or past `newDur` */
export function affectedClips(doc: ProjectDoc, assetId: Id, oldDur: number, newDur: number) {
  const out: { timelineId: Id; timelineName: string; clip: Clip }[] = []
  if (Math.abs(oldDur - newDur) < EPS) return out
  for (const t of doc.timelines) {
    for (const c of t.clips) {
      if (c.source.kind !== 'asset' || c.source.id !== assetId || c.mode !== 'once') continue
      if (c.out >= oldDur - EPS || c.out > newDur + EPS) out.push({ timelineId: t.id, timelineName: t.name, clip: c })
    }
  }
  return out
}

/** playlist items that play the asset without a fixed hold → they simply follow the new length */
export function affectedItems(doc: ProjectDoc, assetId: Id) {
  return doc.playlists.flatMap((p) => p.items.filter((i) => i.source.kind === 'asset' && i.source.id === assetId && i.hold == null).map((i) => ({ playlist: p, item: i })))
}

/** make `n` the current version and adapt clip timing. Mutates `doc` (call inside pj.commit). */
export function switchVersion(doc: ProjectDoc, assetId: Id, n: number, mode: RippleMode, oldDur?: number) {
  const a = byId(doc.assets, assetId)
  const next = a?.versions.find((v) => v.n === n)
  if (!a || !next) return
  const before = oldDur ?? currentVersion(a)?.duration ?? 0
  a.currentVersion = n
  if (a.kind === 'image') return
  const newDur = next.duration
  const hits = affectedClips(doc, assetId, before, newDur).sort((x, y) => x.clip.start - y.clip.start)
  for (const { timelineId, clip: snap } of hits) {
    const t = byId(doc.timelines, timelineId)!
    const c = byId(t.clips, snap.id)!
    const oldEnd = clipEnd(c)
    const wanted = c.out >= before - EPS ? newDur : Math.min(c.out, newDur)
    if (mode === 'shift') {
      c.out = Math.max(c.in + EPS, wanted)
      const delta = clipLength(c) - (oldEnd - c.start)
      for (const o of t.clips) if (o.id !== c.id && o.layerId === c.layerId && o.start >= oldEnd - EPS) o.start = Math.max(0, o.start + delta)
    } else {
      const nextStart = Math.min(...t.clips.filter((o) => o.id !== c.id && o.layerId === c.layerId && o.start >= oldEnd - EPS).map((o) => o.start), Infinity)
      const room = c.in + (nextStart - c.start) * c.speed
      c.out = Math.max(c.in + EPS, Math.min(wanted, room))
    }
  }
}

/** add `v` as version n+1 and switch to it */
export function addVersion(doc: ProjectDoc, assetId: Id, v: Omit<AssetVersion, 'n'>, mode: RippleMode): number {
  const a = byId(doc.assets, assetId)
  if (!a) return 0
  const oldDur = currentVersion(a)?.duration ?? 0
  const n = Math.max(0, ...a.versions.map((x) => x.n)) + 1
  a.versions.push({ ...v, n })
  switchVersion(doc, assetId, n, mode, oldDur)
  return n
}

/** "Intro_Black_Hall_v4.mov" → "intro_black_hall" (watch-folder "Replace previous version" matching) */
export const baseName = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_\s-]*v\d+$/i, '').toLowerCase()
export const findPrevious = (assets: Asset[], fileName: string) => assets.find((a) => baseName(a.name) === baseName(fileName))
