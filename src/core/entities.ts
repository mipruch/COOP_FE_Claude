// Generic, model-level operations shared by every module: naming, rename, delete,
// duplicate, routing (feed vs layer target). Modules call these instead of re-implementing.
import type { EntityRef, Id, ProjectDoc, SourceRef, TargetRef } from './model'
import { uid } from './model'
import { byId } from './resolve'

type Named = { id: Id; name: string }

/** find any entity by ref (clips/layers/cues are nested in timelines, items in playlists) */
export function findEntity(doc: ProjectDoc, ref: EntityRef): Named | undefined {
  switch (ref.kind) {
    case 'asset': return byId(doc.assets, ref.id)
    case 'folder': return byId(doc.folders, ref.id)
    case 'timeline': return byId(doc.timelines, ref.id)
    case 'playlist': return byId(doc.playlists, ref.id)
    case 'pc': return byId(doc.pcs, ref.id)
    case 'display': return byId(doc.displays, ref.id)
    case 'region': return byId(doc.regions, ref.id)
    case 'group': return byId(doc.groups, ref.id)
    case 'clip': for (const t of doc.timelines) { const c = byId(t.clips, ref.id); if (c) return c } return
    case 'layer': for (const t of doc.timelines) { const l = byId(t.layers, ref.id); if (l) return l } return
    case 'cue': for (const t of doc.timelines) { const q = byId(t.cues, ref.id); if (q) return q } return
    case 'output': for (const p of doc.pcs) { const o = byId(p.outputs, ref.id); if (o) return o } return
    case 'playlistItem': for (const p of doc.playlists) { const it = byId(p.items, ref.id); if (it) return { id: it.id, name: sourceName(doc, it.source) } } return
    case 'mapping': { const m = byId(doc.mappings, ref.id); return m ? { id: m.id, name: 'Mapping' } : undefined }
  }
}

export const KIND_LABEL: Record<EntityRef['kind'], string> = {
  asset: 'Media Asset', folder: 'Folder', timeline: 'Timeline', playlist: 'Playlist', playlistItem: 'Playlist Item',
  clip: 'Clip', layer: 'Layer', cue: 'Cue', pc: 'PC', output: 'Output', display: 'Display', region: 'Region',
  group: 'Region Group', mapping: 'Mapping',
}

export function sourceName(doc: ProjectDoc, s: SourceRef | null | undefined): string {
  if (!s) return '—'
  const e = s.kind === 'asset' ? byId(doc.assets, s.id) : s.kind === 'playlist' ? byId(doc.playlists, s.id) : s.kind === 'region' ? byId(doc.regions, s.id) : byId(doc.timelines, s.id)
  return e?.name ?? 'Missing source'
}
export const targetName = (doc: ProjectDoc, t: TargetRef) =>
  !t ? 'No target' : (t.kind === 'region' ? byId(doc.regions, t.id) : byId(doc.groups, t.id))?.name ?? 'Missing target'

export function canRename(ref: EntityRef) { return !['mapping', 'playlistItem', 'output'].includes(ref.kind) || ref.kind === 'output' }

export function renameEntity(doc: ProjectDoc, ref: EntityRef, name: string) {
  const e = findEntity(doc, ref)
  if (e && 'name' in e && ref.kind !== 'playlistItem') e.name = name.trim() || e.name
}

/** what lives in a folder */
export const folderItems = (doc: ProjectDoc, folderId: Id): EntityRef[] => [
  ...doc.assets.filter((a) => a.folderId === folderId).map((a): EntityRef => ({ kind: 'asset', id: a.id })),
  ...doc.pcs.filter((p) => p.folderId === folderId).map((p): EntityRef => ({ kind: 'pc', id: p.id })),
  ...doc.displays.filter((d) => d.folderId === folderId).map((d): EntityRef => ({ kind: 'display', id: d.id })),
]

/** remove an entity and every dangling reference to it. Returns a short description. */
export function deleteEntity(doc: ProjectDoc, ref: EntityRef): string {
  const id = ref.id
  switch (ref.kind) {
    case 'asset': {
      // clips/items keep pointing at the id → they show the "missing source" state (designed)
      doc.assets = doc.assets.filter((a) => a.id !== id)
      return 'asset'
    }
    case 'folder':
      // the folder's contents go with it (assets, PCs, displays — each through its own cleanup)
      for (const r of folderItems(doc, id)) deleteEntity(doc, r)
      doc.folders = doc.folders.filter((f) => f.id !== id)
      return 'folder'
    case 'timeline':
      doc.timelines = doc.timelines.filter((t) => t.id !== id)
      clearSourceRefs(doc, (s) => s.kind === 'timeline' && s.id === id)
      return 'timeline'
    case 'playlist':
      doc.playlists = doc.playlists.filter((p) => p.id !== id)
      clearSourceRefs(doc, (s) => s.kind === 'playlist' && s.id === id)
      return 'playlist'
    case 'clip': for (const t of doc.timelines) t.clips = t.clips.filter((c) => c.id !== id); return 'clip'
    case 'cue': for (const t of doc.timelines) t.cues = t.cues.filter((c) => c.id !== id); return 'cue'
    case 'layer':
      for (const t of doc.timelines) { t.layers = t.layers.filter((l) => l.id !== id); t.clips = t.clips.filter((c) => c.layerId !== id) }
      return 'layer'
    case 'playlistItem': for (const p of doc.playlists) p.items = p.items.filter((i) => i.id !== id); return 'item'
    case 'pc':
      doc.pcs = doc.pcs.filter((p) => p.id !== id)
      doc.mappings = doc.mappings.filter((m) => m.pcId !== id)
      for (const d of doc.displays) if (d.pcId === id) { d.pcId = null; d.outputId = null }
      return 'PC'
    case 'display': doc.displays = doc.displays.filter((d) => d.id !== id); return 'display'
    case 'region':
      doc.regions = doc.regions.filter((r) => r.id !== id)
      doc.mappings = doc.mappings.filter((m) => m.regionId !== id)
      for (const g of doc.groups) g.regionIds = g.regionIds.filter((r) => r !== id)
      clearTargets(doc, (t) => t.kind === 'region' && t.id === id)
      clearSourceRefs(doc, (s) => s.kind === 'region' && s.id === id) // its output used as a clip elsewhere
      return 'region'
    case 'group':
      for (const r of doc.regions) if (r.groupId === id) r.groupId = null
      doc.groups = doc.groups.filter((g) => g.id !== id)
      clearTargets(doc, (t) => t.kind === 'group' && t.id === id)
      return 'group'
    case 'mapping': doc.mappings = doc.mappings.filter((m) => m.id !== id); return 'mapping'
    case 'output': return 'output'
  }
}

function clearSourceRefs(doc: ProjectDoc, pred: (s: SourceRef) => boolean) {
  for (const t of doc.timelines) t.clips = t.clips.filter((c) => !pred(c.source))
  for (const p of doc.playlists) p.items = p.items.filter((i) => !pred(i.source))
  for (const r of [...doc.regions, ...doc.groups]) if (r.feed && pred(r.feed)) r.feed = null
}
function clearTargets(doc: ProjectDoc, pred: (t: NonNullable<TargetRef>) => boolean) {
  for (const t of doc.timelines) for (const l of t.layers) if (l.target && pred(l.target)) l.target = null
}

export function duplicateEntity(doc: ProjectDoc, ref: EntityRef): Id | null {
  // deep copy via JSON: document objects may be reactive proxies, which structuredClone rejects
  const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x))
  // "Intro.mov" → "Intro copy.mov" → "Intro copy 2.mov"
  const copyName = (n: string) => {
    const [, base, ext = ''] = /^(.*?)(\.[a-z0-9]{2,4})?$/i.exec(n)!
    const b = / copy( \d+)?$/.test(base) ? base.replace(/ copy( (\d+))?$/, (_, __, k) => ` copy ${Number(k ?? 1) + 1}`) : `${base} copy`
    return b + ext
  }
  switch (ref.kind) {
    case 'asset': { const a = byId(doc.assets, ref.id); if (!a) return null; const c = { ...plain(a), id: uid('a'), name: copyName(a.name) }; doc.assets.push(c); return c.id }
    case 'timeline': { const t = byId(doc.timelines, ref.id); if (!t) return null; const c = plain(t); c.id = uid('tl'); c.name = copyName(t.name); const map = new Map<Id, Id>(); for (const l of c.layers) { const n = uid('l'); map.set(l.id, n); l.id = n; l.target = null } for (const cl of c.clips) { cl.id = uid('c'); cl.layerId = map.get(cl.layerId)! } for (const q of c.cues) q.id = uid('q'); doc.timelines.push(c); return c.id }
    case 'playlist': { const p = byId(doc.playlists, ref.id); if (!p) return null; const c = plain(p); c.id = uid('pl'); c.name = copyName(p.name); for (const i of c.items) i.id = uid('pi'); doc.playlists.push(c); return c.id }
    case 'clip': for (const t of doc.timelines) { const cl = byId(t.clips, ref.id); if (cl) { const c = { ...plain(cl), id: uid('c'), start: cl.start + (cl.out - cl.in) / cl.speed }; t.clips.push(c); return c.id } } return null
    case 'playlistItem': for (const p of doc.playlists) { const i = p.items.findIndex((x) => x.id === ref.id); if (i >= 0) { const c = { ...plain(p.items[i]), id: uid('pi') }; p.items.splice(i + 1, 0, c); return c.id } } return null
    case 'region': { const r = byId(doc.regions, ref.id); if (!r) return null; const c = { ...plain(r), id: uid('r'), name: copyName(r.name), groupId: null, feed: null }; c.pose.pos.x += r.width / 1000 + 0.2; doc.regions.push(c); return c.id }
    case 'display': { const d = byId(doc.displays, ref.id); if (!d) return null; const c = { ...plain(d), id: uid('d'), name: copyName(d.name), pcId: null, outputId: null }; doc.displays.push(c); return c.id }
    case 'folder': { const f = byId(doc.folders, ref.id); if (!f) return null; const c = { ...plain(f), id: uid('f'), name: copyName(f.name) }; doc.folders.push(c); return c.id }
    default: return null
  }
}

// ---------- routing: one content owner per region (feed XOR layer) ----------
export interface RouteChange { replaced: string[] }

/** send a source straight to a region/group. Clears layer targets that pointed there. */
export function setFeed(doc: ProjectDoc, target: NonNullable<TargetRef>, source: SourceRef | null): RouteChange {
  const replaced: string[] = []
  const regionIds = target.kind === 'region' ? [target.id] : byId(doc.groups, target.id)?.regionIds ?? []
  for (const t of doc.timelines) for (const l of t.layers) {
    if (!l.target) continue
    const hits = l.target.kind === 'region' ? regionIds.includes(l.target.id) : l.target.id === target.id || regionIds.some((r) => byId(doc.groups, l.target!.id)?.regionIds.includes(r))
    if (hits && source) { replaced.push(`${t.name} · ${l.name}`); l.target = null }
  }
  const ent = target.kind === 'region' ? byId(doc.regions, target.id) : byId(doc.groups, target.id)
  if (ent?.feed && source) replaced.push(sourceName(doc, ent.feed))
  if (ent) ent.feed = source
  // a group feed overrides member feeds
  if (target.kind === 'group') for (const r of doc.regions) if (regionIds.includes(r.id) && r.feed && source) { replaced.push(`${r.name}: ${sourceName(doc, r.feed)}`); r.feed = null }
  return { replaced }
}

/** route a timeline layer to a region/group. Clears direct feeds on those regions. */
export function setLayerTarget(doc: ProjectDoc, timelineId: Id, layerId: Id, target: TargetRef): RouteChange {
  const replaced: string[] = []
  const t = byId(doc.timelines, timelineId)
  const l = t && byId(t.layers, layerId)
  if (!l) return { replaced }
  l.target = target
  if (!target) return { replaced }
  const regionIds = target.kind === 'region' ? [target.id] : byId(doc.groups, target.id)?.regionIds ?? []
  for (const r of doc.regions) if (regionIds.includes(r.id) && r.feed) { replaced.push(`${r.name}: ${sourceName(doc, r.feed)}`); r.feed = null }
  for (const g of doc.groups) if ((g.id === target.id || g.regionIds.some((x) => regionIds.includes(x))) && g.feed) { replaced.push(`${g.name}: ${sourceName(doc, g.feed)}`); g.feed = null }
  return { replaced }
}

/** human-readable description of what currently feeds a region (Regions & Feeds pane) */
export function regionsFedBy(doc: ProjectDoc, source: SourceRef): Id[] {
  const out: Id[] = []
  for (const r of doc.regions) if (r.feed?.kind === source.kind && r.feed.id === source.id) out.push(r.id)
  for (const g of doc.groups) if (g.feed?.kind === source.kind && g.feed.id === source.id) out.push(g.id)
  return out
}

/** all pickable entities of a kind, for context-menu submenus and palette "pick" steps */
export function listEntities(doc: ProjectDoc, kind: EntityRef['kind']): { ref: EntityRef; name: string; hint?: string }[] {
  const m = (arr: { id: Id; name: string }[], hint?: (x: never) => string) => arr.map((x) => ({ ref: { kind, id: x.id }, name: x.name, hint: hint?.(x as never) }))
  switch (kind) {
    case 'asset': return m(doc.assets)
    case 'timeline': return m(doc.timelines)
    case 'playlist': return m(doc.playlists)
    case 'pc': return m(doc.pcs, (p: { ip: string }) => p.ip)
    case 'display': return m(doc.displays)
    case 'region': return [...m(doc.regions, (r: { width: number; height: number }) => `${r.width}×${r.height}`), ...doc.groups.map((g) => ({ ref: { kind: 'group' as const, id: g.id }, name: g.name, hint: 'Region Group' }))]
    case 'group': return m(doc.groups)
    case 'folder': return m(doc.folders)
    default: return []
  }
}
