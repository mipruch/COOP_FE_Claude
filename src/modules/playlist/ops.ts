// Pure playlist edits (UC4), bun-testable. Call inside pj.commit.
import type { Id, Playlist, PlaylistItem, ProjectDoc, SourceRef } from '@/core/model'
import { uid } from '@/core/model'
import { byId, itemDuration, wouldCycle } from '@/core/resolve'

/** insert sources at `index`; sources that would contain the playlist itself are skipped */
export function insertSources(doc: ProjectDoc, playlistId: Id, sources: (SourceRef | Omit<PlaylistItem, 'id'>)[], index = Infinity) {
  const p = byId(doc.playlists, playlistId)
  const added: Id[] = []
  const skipped: SourceRef[] = []
  if (!p) return { added, skipped }
  const items = sources.map((s) => ('source' in s ? JSON.parse(JSON.stringify(s)) as Omit<PlaylistItem, 'id'> : { source: { kind: s.kind, id: s.id } })).filter((it) => {
    if (!wouldCycle(doc, playlistId, it.source)) return true
    skipped.push(it.source)
    return false
  }).map((it) => ({ ...it, id: uid('pi') }))
  p.items.splice(Math.min(Math.max(0, index), p.items.length), 0, ...items)
  added.push(...items.map((i) => i.id))
  return { added, skipped }
}

/** move items (keeping their relative order) so they land before the item now at `index` */
export function moveItems(p: Playlist, ids: Id[], index: number) {
  const moving = p.items.filter((i) => ids.includes(i.id))
  const before = p.items.slice(0, index).filter((i) => !ids.includes(i.id)).length
  const rest = p.items.filter((i) => !ids.includes(i.id))
  rest.splice(before, 0, ...moving)
  p.items.splice(0, p.items.length, ...rest) // in place: a fresh array of reactive proxies would break structuredClone in commit
}

/** start time of every item (+ total) */
export function itemStarts(doc: ProjectDoc, p: Playlist): { starts: number[]; durs: number[]; total: number } {
  const durs = p.items.map((it) => itemDuration(doc, it, [p.id]))
  const starts: number[] = []
  let t = 0
  for (const d of durs) { starts.push(t); t += d }
  return { starts, durs, total: t }
}
