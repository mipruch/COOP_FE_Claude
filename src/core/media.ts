// Media registry: uploaded Files live here (never in the project doc), addressed by blobId.
// Object URLs stream from disk, so large files are never read into memory.
import type { Asset, AssetVersion, Id } from './model'
import { currentVersion } from './resolve'

interface Entry { file: File; url: string; thumb?: string; waveform?: number[] }
const blobs = new Map<Id, Entry>()
let n = 0

export function registerFile(file: File): Id {
  const id = `blob_${++n}_${Date.now().toString(36)}`
  blobs.set(id, { file, url: URL.createObjectURL(file) })
  return id
}
export const blobEntry = (id: Id) => blobs.get(id)
export function setThumb(blobId: Id, thumb: string) { const e = blobs.get(blobId); if (e) e.thumb = thumb }

/** playable URL of a version (uploaded blob or bundled demo proxy) */
export function versionUrl(v: AssetVersion | undefined): string | undefined {
  if (!v) return undefined
  if (v.blobId) return blobs.get(v.blobId)?.url
  return v.demoUrl
}
export const assetUrl = (a: Asset | undefined, n?: number) => (a ? versionUrl(currentVersion(a, n)) : undefined)

/** deterministic fake waveform (simulated, per brief) seeded by name */
export function waveform(seed: string, bars = 120): number[] {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const out: number[] = []
  for (let i = 0; i < bars; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    const r = ((h >>> 0) % 1000) / 1000
    out.push(0.25 + 0.6 * Math.abs(Math.sin(i / 7 + r)) * (0.5 + r / 2))
  }
  return out
}
