// Simulated assistant: keyword/regex intents over the LIVE project state. No LLM, no network.
// Answers explain the state and PROPOSE actions as chips; nothing here executes anything
// (transparent automation, thesis ch. 5.3 / 6.7.8). Pure: runs under `bun test`.
import type { DistributionEntry, EntityKind, EntityRef, Id, PCRuntime, PCStatus, ProjectDoc, SourceRef } from '@/core/model'
import { activeClipsAt, assetDuration, byId, fmtTC, playlistItemAt, resolveSignal, type ClockFn } from '@/core/resolve'
import { findEntity, KIND_LABEL, setFeed, sourceName, targetName } from '@/core/entities'

export interface AskState {
  doc: ProjectDoc
  /** what the outputs show (device / "what's playing" answers read this) */
  liveDoc: ProjectDoc
  pcs: Record<Id, PCRuntime>
  distribution: Record<Id, Record<Id, DistributionEntry>>
  mode: 'live' | 'preview'
  pending: string[]
  primary?: EntityRef | null
  clock?: ClockFn
  now?: number
}
export interface AssistantAction { label: string; command: string; target?: EntityRef; args?: Record<string, unknown> }
export type BadgeTone = 'danger' | 'warning' | 'success' | 'accent' | 'muted'
export interface Answer {
  text: string
  /** the object the answer is about (Figma "Action Card") */
  card?: { title: string; badge?: { tone: BadgeTone; label: string } }
  actions: AssistantAction[]
}

// ---------- loose name matching: case/diacritics-insensitive, partial ----------
export const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const words = (s: string) => norm(s).split(/[^a-z0-9]+/).filter(Boolean)
const nameWords = (name: string) => words(name.replace(/\.[a-z0-9]{2,4}$/i, ''))
// generic words never count as a partial hit ("region" must not match every region)
const STOP = new Set(('the and for with what whats why how where which are does show play playing plays from into this that can you fix '
  + 'map connect send build make create playlist playlists timeline region regions group pc pcs display displays file files folder asset '
  + 'assets offline online missing wrong problem problems status output new main loop hall video audio stage lobby').split(' '))

export interface Mention { ref: EntityRef; name: string; score: number }

function seqAt(hay: string[], needle: string[]) {
  if (!needle.length) return false
  for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((w, j) => hay[i + j] === w)) return true
  return false
}

/** entities named in `q`, best first. Full name (as word sequence) beats a partial word hit. */
export function mentions(q: string, doc: ProjectDoc, kinds: EntityKind[] = ['pc', 'display', 'region', 'group', 'asset', 'playlist', 'timeline', 'folder']): Mention[] {
  const qw = words(q)
  const out: Mention[] = []
  const pools: Partial<Record<EntityKind, { id: Id; name: string }[]>> = {
    pc: doc.pcs, display: doc.displays, region: doc.regions, group: doc.groups, asset: doc.assets,
    playlist: doc.playlists, timeline: doc.timelines, folder: doc.folders.filter((f) => f.scope === 'assets'),
  }
  for (const kind of kinds) for (const e of pools[kind] ?? []) {
    const nw = nameWords(e.name)
    let score = 0
    if (seqAt(qw, nw) || (nw.length > 1 && qw.includes(nw.join('')))) score = 100 + nw.length
    else {
      const hits = nw.filter((n) => qw.some((w) => w.length >= 3 && !STOP.has(w) && (n.startsWith(w) || (n.length >= 4 && w.startsWith(n))))).length
      if (hits) score = (10 * hits) / nw.length
    }
    if (score) out.push({ ref: { kind, id: e.id }, name: e.name, score })
  }
  return out.sort((a, b) => b.score - a.score)
}
const best = (q: string, doc: ProjectDoc, kinds: EntityKind[]) => mentions(q, doc, kinds)[0]

// ---------- small formatting helpers ----------
export function ago(ms: number) {
  const m = Math.round(ms / 60_000)
  if (m < 1) return 'less than a minute'
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} d`
}
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const STATUS_TONE: Record<PCStatus, BadgeTone> = { online: 'success', warning: 'warning', offline: 'danger', booting: 'accent' }
const STATUS_LABEL: Record<PCStatus, string> = { online: 'Online', warning: 'Warning', offline: 'Offline', booting: 'Restarting' }
const status = (s: AskState, pcId: Id): PCStatus => s.pcs[pcId]?.status ?? 'offline'
const signal = (s: AskState) => resolveSignal(s.liveDoc, (id) => status(s, id))
const previewNote = (s: AskState) => (s.mode === 'preview' ? ' Edits go to Preview, so the outputs change only after Take to Live.' : '')
const reveal = (label: string, target: EntityRef): AssistantAction => ({ label, command: 'assistant.reveal', target })
const pcName = (s: AskState, id: Id) => byId(s.doc.pcs, id)?.name ?? byId(s.liveDoc.pcs, id)?.name ?? id
const outName = (s: AskState, pcId: Id, outId: Id) => `${pcName(s, pcId)} · ${byId(s.doc.pcs, pcId)?.outputs.find((o) => o.id === outId)?.name ?? outId}`

// ---------- 1. device status / diagnosis (UC9, UC10) ----------
export function pcAnswer(s: AskState, pcId: Id, prefix = ''): Answer {
  const pc = byId(s.doc.pcs, pcId)
  if (!pc) return { text: 'I can’t find that PC in the project.', actions: [] }
  const r = s.pcs[pcId]
  const st = status(s, pcId)
  const now = s.now ?? Date.now()
  const sig = signal(s)
  const lines: string[] = []
  if (st === 'offline') lines.push(`${pc.name} is offline${r?.reason ? ` – ${r.reason}` : ''}. Last seen ${r ? ago(now - r.lastSeen) : 'never'} ago (${pc.ip}).`)
  else if (st === 'booting') lines.push(`${pc.name} is restarting. Last seen ${r ? ago(now - r.lastSeen) : 'never'} ago.`)
  else if (st === 'warning') lines.push(`${pc.name} is running with a warning – ${r?.reason ?? 'unknown cause'}. GPU ${r?.metrics.gpu ?? 0} %, ${r?.metrics.temp ?? 0} °C.`)
  else lines.push(`${pc.name} is online and reports no problems: GPU ${r?.metrics.gpu ?? 0} %, ${r?.metrics.temp ?? 0} °C.`)

  const regions = s.liveDoc.regions.filter((x) => sig.regions[x.id]?.outputs.some((o) => o.pcId === pcId))
  if (regions.length) {
    const dark = regions.filter((x) => sig.regions[x.id].hasContent && !sig.regions[x.id].live)
    lines.push(`It drives ${list(regions.map((x) => x.name))}${dark.length ? ` – ${list(dark.map((x) => x.name))} ${dark.length > 1 ? 'are' : 'is'} not LIVE now` : ''}.`)
  } else lines.push('No region is mapped to its outputs.')
  const displays = s.doc.displays.filter((d) => d.pcId === pcId)
  if (displays.length) lines.push(`Connected displays: ${list(displays.map((d) => d.name))}.`)
  const missing = s.doc.assets.filter((a) => s.distribution[a.id]?.[pcId]?.state === 'missing')
  if (missing.length) lines.push(`Files missing there: ${list(missing.map((a) => a.name))}.`)
  else if (Object.values(s.distribution).some((m) => m[pcId])) lines.push('All files it needs are present or being copied.')

  const actions: AssistantAction[] = [{ label: 'Restart', command: 'pc.restart', target: { kind: 'pc', id: pcId }, args: { picked: { kind: 'pc', id: pcId } } }]
  if (st === 'online' || st === 'warning') actions.push({ label: 'Identify', command: 'pc.identify', target: { kind: 'pc', id: pcId } })
  if (missing[0]) actions.push(redistribute(s, missing[0].id, pcId))
  actions.push(reveal('Show PC', { kind: 'pc', id: pcId }))
  return { text: prefix + lines.join(' '), card: { title: pc.name, badge: { tone: STATUS_TONE[st], label: STATUS_LABEL[st] } }, actions }
}

export function problemsAnswer(s: AskState): Answer {
  const bad = s.doc.pcs.filter((p) => status(s, p.id) !== 'online')
  const now = s.now ?? Date.now()
  if (!bad.length) return { text: `All ${plural(s.doc.pcs.length, 'PC')} are online and none reports a warning.`, actions: [] }
  const sig = signal(s)
  const dark = s.liveDoc.regions.filter((r) => sig.regions[r.id]?.hasContent && !sig.regions[r.id].live).map((r) => r.name)
  const lines = bad.map((p) => {
    const r = s.pcs[p.id]
    const st = status(s, p.id)
    return `• ${p.name} – ${STATUS_LABEL[st].toLowerCase()}${r?.reason ? `: ${r.reason}` : ''}${st === 'offline' && r ? ` (last seen ${ago(now - r.lastSeen)} ago)` : ''}`
  })
  return {
    text: `${bad.length} of ${plural(s.doc.pcs.length, 'PC')} need attention:\n${lines.join('\n')}${dark.length ? `\nNot LIVE because of this: ${list(dark)}.` : ''}`,
    actions: bad.slice(0, 3).map((p) => reveal(`Show ${p.name}`, { kind: 'pc', id: p.id })),
  }
}

// ---------- 2. files / distribution ----------
function redistribute(s: AskState, assetId: Id, pcId: Id): AssistantAction {
  const offline = ['offline', 'booting'].includes(status(s, pcId))
  return {
    label: offline ? 'Redistribute when online' : 'Redistribute', command: 'media.redistribute',
    target: { kind: 'asset', id: assetId }, args: { pcId, picked: { kind: 'pc', id: pcId } },
  }
}

export function filesAnswer(s: AskState, filter: { assetId?: Id; pcId?: Id } = {}): Answer {
  const now = s.now ?? Date.now()
  const missing: { assetId: Id; pcId: Id; waiting: boolean }[] = []
  const copying: string[] = []
  for (const a of s.doc.assets) {
    if (filter.assetId && a.id !== filter.assetId) continue
    for (const [pcId, e] of Object.entries(s.distribution[a.id] ?? {})) {
      if (filter.pcId && pcId !== filter.pcId) continue
      if (e.state === 'missing') missing.push({ assetId: a.id, pcId, waiting: !!e.pendingWhenOnline })
      else if (e.state === 'distributing' || e.state === 'queued') copying.push(`${a.name} → ${pcName(s, pcId)} (${e.state === 'queued' ? 'queued' : `${Math.round(e.progress * 100)} %`})`)
    }
  }
  // clips whose source was deleted from the library
  const broken = filter.pcId || filter.assetId ? [] : s.doc.timelines.flatMap((t) => t.clips.filter((c) => c.source.kind === 'asset' && !byId(s.doc.assets, c.source.id)).map((c) => `${c.name} in ${t.name}`))
  const name = (id: Id) => byId(s.doc.assets, id)?.name ?? id
  const why = (pcId: Id) => {
    const r = s.pcs[pcId]
    const st = status(s, pcId)
    return st === 'offline' || st === 'booting' ? `that PC has been ${st === 'offline' ? 'offline' : 'restarting'} for ${r ? ago(now - r.lastSeen) : 'a while'}` : 'the copy failed or never started'
  }

  if (missing.length === 1 && !filter.pcId) {
    const m = missing[0]
    const offline = ['offline', 'booting'].includes(status(s, m.pcId))
    return {
      text: `${name(m.assetId)} isn’t on ${pcName(s, m.pcId)} – ${why(m.pcId)}. ${m.waiting ? 'It is already queued and will copy automatically when the PC reconnects.' : offline ? 'It can be redistributed automatically as soon as the PC reconnects.' : 'It can be copied again now.'}`
        + (copying.length ? `\nStill copying: ${copying.join(', ')}.` : '')
        + (broken.length ? `\nAlso, ${list(broken)} ${broken.length === 1 ? 'points' : 'point'} to a file deleted from the library.` : ''),
      card: { title: name(m.assetId), badge: { tone: 'danger', label: `Missing on ${pcName(s, m.pcId)}` } },
      actions: [...(m.waiting ? [] : [redistribute(s, m.assetId, m.pcId)]), reveal('Show PC', { kind: 'pc', id: m.pcId })],
    }
  }
  const lines: string[] = []
  if (missing.length) lines.push(`${plural(missing.length, 'file')} missing:\n${missing.map((m) => `• ${name(m.assetId)} on ${pcName(s, m.pcId)} – ${why(m.pcId)}${m.waiting ? ' (queued for when it reconnects)' : ''}`).join('\n')}`)
  if (copying.length) lines.push(`Copying: ${copying.join(', ')}.`)
  if (broken.length) lines.push(`${plural(broken.length, 'clip')} point${broken.length === 1 ? 's' : ''} to a file deleted from the library: ${list(broken)}.`)
  if (!lines.length) {
    const scope = filter.assetId ? name(filter.assetId) : filter.pcId ? `Everything ${pcName(s, filter.pcId)} needs` : 'Every file'
    return { text: `${scope} is synced on all PCs that need it. Nothing is missing.`, actions: [] }
  }
  return {
    text: lines.join('\n'),
    actions: missing.filter((m) => !m.waiting).slice(0, 3).map((m) => ({ ...redistribute(s, m.assetId, m.pcId), label: `Redistribute ${name(m.assetId)}` })),
  }
}

// ---------- 3. what plays where ----------
function describeFeeds(s: AskState, regionIds: Id[]) {
  const sig = signal(s)
  const seen = new Set<string>()
  const parts: string[] = []
  const sources: SourceRef[] = []
  for (const rid of regionIds) for (const f of sig.regions[rid]?.feeds ?? []) {
    if (f.via === 'feed') {
      const key = `feed:${f.source.kind}:${f.source.id}`
      if (seen.has(key)) continue
      seen.add(key)
      sources.push(f.source)
      let now = ''
      if (f.source.kind === 'playlist' && s.clock) {
        const p = byId(s.liveDoc.playlists, f.source.id)
        const at = p && playlistItemAt(s.liveDoc, p, s.clock('playlist', p.id))
        if (at) now = ` – now ${sourceName(s.liveDoc, at.item.source)}`
      }
      parts.push(`the ${KIND_LABEL[f.source.kind].toLowerCase()} ${sourceName(s.liveDoc, f.source)} (direct feed${f.groupId ? ` via group ${byId(s.liveDoc.groups, f.groupId)?.name}` : ''})${now}`)
    } else {
      const key = `layer:${f.timelineId}:${f.layerIds.join()}`
      if (seen.has(key)) continue
      seen.add(key)
      const tl = byId(s.liveDoc.timelines, f.timelineId)
      if (!tl) continue
      sources.push({ kind: 'timeline', id: tl.id })
      const layers = tl.layers.filter((l) => f.layerIds.includes(l.id)).map((l) => l.name)
      let now = ''
      if (s.clock) {
        const t = s.clock('timeline', tl.id)
        const clips = activeClipsAt(tl, t).filter((c) => f.layerIds.includes(c.layerId)).map((c) => c.name)
        now = clips.length ? ` – now ${list(clips)} at ${fmtTC(t, tl.fps)}` : ` – nothing on ${layers.length > 1 ? 'these layers' : 'this layer'} at ${fmtTC(t, tl.fps)}`
      }
      parts.push(`timeline ${tl.name}, ${layers.length > 1 ? 'layers' : 'layer'} ${list(layers)}${now}`)
    }
  }
  return { parts, sources, sig }
}

export function playingAnswer(s: AskState, ref: EntityRef): Answer {
  const g = ref.kind === 'group' ? byId(s.liveDoc.groups, ref.id) : undefined
  const r = ref.kind === 'region' ? byId(s.liveDoc.regions, ref.id) : undefined
  const name = g?.name ?? r?.name
  if (!name) return { text: 'That region doesn’t exist on the outputs (yet).', actions: [] }
  const ids = g ? g.regionIds : [ref.id]
  const { parts, sources, sig } = describeFeeds(s, ids)
  const live = ids.some((id) => sig.regions[id]?.live)
  const warnings = [...new Set(ids.flatMap((id) => sig.regions[id]?.warnings ?? []))]
  const actions: AssistantAction[] = [{ label: 'Show in Canvas', command: 'entity.showCanvas', target: ref }]
  if (sources[0]) actions.push(reveal(`Show ${sourceName(s.liveDoc, sources[0])}`, { kind: sources[0].kind, id: sources[0].id }))
  const pend = s.mode === 'preview' && s.pending.length ? ` (This is what the outputs show; ${plural(s.pending.length, 'change')} are still waiting in Preview.)` : ''
  if (!parts.length) {
    return {
      text: `${name} has no content routed to it. Send media to it from the Asset Browser, or route a timeline layer to it.${pend}`,
      card: { title: name, badge: { tone: 'muted', label: 'No content' } }, actions,
    }
  }
  return {
    text: `${name} shows ${list(parts)}. ${live ? 'It is LIVE.' : `It is not LIVE${warnings.length ? `: ${warnings.join('; ')}` : ''}.`}${pend}`,
    card: { title: name, badge: live ? { tone: 'danger', label: 'LIVE' } : { tone: 'muted', label: 'Not live' } }, actions,
  }
}

export function overviewAnswer(s: AskState): Answer {
  const lines: string[] = []
  const done = new Set<Id>()
  for (const g of s.liveDoc.groups) {
    const { parts } = describeFeeds(s, g.regionIds)
    g.regionIds.forEach((id) => done.add(id))
    lines.push(`• ${g.name}: ${parts.length ? list(parts) : 'nothing'}`)
  }
  for (const r of s.liveDoc.regions) if (!done.has(r.id)) {
    const { parts } = describeFeeds(s, [r.id])
    lines.push(`• ${r.name}: ${parts.length ? list(parts) : 'nothing'}`)
  }
  return { text: `On the outputs right now:\n${lines.join('\n')}`, actions: [{ label: 'Go to Mapping layout', command: 'ws.mapping' }] }
}

export function whereAnswer(s: AskState, src: SourceRef): Answer {
  const d = s.liveDoc
  const name = sourceName(d, src)
  const same = (x: SourceRef) => x.kind === src.kind && x.id === src.id
  const places: string[] = []
  let firstTarget: EntityRef | null = null
  for (const r of [...d.regions, ...d.groups]) if (r.feed && same(r.feed)) {
    const kind = 'regionIds' in r ? 'group' : 'region'
    places.push(`${r.name} (direct feed)`)
    firstTarget ??= { kind, id: r.id }
  }
  for (const t of d.timelines) for (const c of t.clips) if (same(c.source)) {
    const l = t.layers.find((x) => x.id === c.layerId)
    places.push(`${t.name} › ${l?.name ?? 'layer'} at ${fmtTC(c.start, t.fps)} → ${l?.target ? targetName(d, l.target) : 'not routed to any region'}`)
    if (l?.target) firstTarget ??= l.target
  }
  for (const p of d.playlists) if (p.items.some((i) => same(i.source))) places.push(`the playlist ${p.name}`)
  const actions: AssistantAction[] = []
  if (firstTarget) actions.push(reveal(`Show ${findEntity(d, firstTarget)?.name}`, firstTarget))
  actions.push(reveal(`Show ${name}`, { kind: src.kind, id: src.id }))
  if (!places.length) return { text: `${name} isn’t used anywhere on the outputs yet. You can send it to a region, e.g. “Send ${name} to ${d.regions[0]?.name ?? 'a region'}”.`, actions }
  return { text: `${name} is used in ${places.length === 1 ? places[0] : `${places.length} places:\n${places.map((p) => `• ${p}`).join('\n')}`}`, actions }
}

// ---------- 4. mapping proposal ----------
export function mapAnswer(s: AskState, q: string): Answer {
  const d = s.doc
  const pcM = best(q, d, ['pc'])
  const tgt = best(q, d, ['region', 'group'])
  const example = 'e.g. “Map IMPERATOR · DP 1 to Region 1”'
  if (!pcM) return { text: `Which PC output should I map? Name the PC and output, ${example}.`, actions: [{ label: 'Go to Mapping layout', command: 'ws.mapping' }] }
  const pc = byId(d.pcs, pcM.ref.id)!
  const qw = words(q)
  const out = pc.outputs.find((o) => seqAt(qw, nameWords(o.name)))
    ?? (pc.outputs.length === 1 ? pc.outputs[0] : pc.outputs.find((o) => !d.mappings.some((m) => m.outputId === o.id)))
  if (!out) return { text: `${pc.name} has ${list(pc.outputs.map((o) => o.name))}. Which one should I map?`, actions: [] }
  if (!tgt) return { text: `Which region should ${pc.name} · ${out.name} show? Regions: ${list(d.regions.map((r) => r.name))}.`, actions: [] }
  const group = tgt.ref.kind === 'group' ? byId(d.groups, tgt.ref.id) : undefined
  let regionId = tgt.ref.id
  if (group) {
    const mine = group.regionIds.find((rid) => d.mappings.some((m) => m.outputId === out.id && m.regionId === rid))
    if (mine) return { text: `${pc.name} · ${out.name} already shows ${byId(d.regions, mine)?.name}, which is part of ${group.name}. Nothing to change.`, actions: [{ label: 'Show in Mapping', command: 'entity.showMapping', target: tgt.ref }] }
    const free = group.regionIds.find((rid) => !d.mappings.some((m) => m.regionId === rid))
    if (!free) {
      const taken = group.regionIds.map((rid) => `${byId(d.regions, rid)?.name} ← ${d.mappings.filter((m) => m.regionId === rid).map((m) => outName(s, m.pcId, m.outputId)).join(', ')}`)
      return { text: `Every region of ${group.name} already has an output:\n${taken.map((t) => `• ${t}`).join('\n')}\nTell me which region ${pc.name} · ${out.name} should take over.`, actions: [{ label: 'Show in Mapping', command: 'entity.showMapping', target: tgt.ref }] }
    }
    regionId = free
  }
  const region = byId(d.regions, regionId)!
  if (d.mappings.some((m) => m.outputId === out.id && m.regionId === regionId)) return { text: `${pc.name} · ${out.name} already shows ${region.name}. Nothing to change.`, actions: [{ label: 'Show in Mapping', command: 'entity.showMapping', target: { kind: 'region', id: regionId } }] }
  const replaced = d.mappings.filter((m) => m.outputId === out.id).map((m) => byId(d.regions, m.regionId)?.name ?? m.regionId)
  const notes: string[] = []
  if (replaced.length) notes.push(`This replaces its current mapping to ${list(replaced)}.`)
  if (out.width !== region.width || out.height !== region.height) notes.push(`The output is ${out.width}×${out.height} but the region is ${region.width}×${region.height}, so it will be scaled.`)
  if (status(s, pc.id) !== 'online') notes.push(`${pc.name} currently ${status(s, pc.id) === 'warning' ? 'reports a warning' : `is ${status(s, pc.id)}`}, so check it before relying on this output.`)
  return {
    text: `Proposed mapping: ${pc.name} · ${out.name} → ${region.name}${group ? ` (first free region of ${group.name})` : ''}. ${notes.join(' ')}${previewNote(s)} Nothing has changed yet.`,
    card: { title: `${pc.name} · ${out.name} → ${region.name}`, badge: { tone: 'accent', label: 'Proposal' } },
    actions: [
      { label: 'Apply mapping', command: 'assistant.applyMapping', args: { pcId: pc.id, outputId: out.id, regionId } },
      { label: 'Show in Mapping', command: 'entity.showMapping', target: { kind: 'region', id: regionId } },
    ],
  }
}

// ---------- 5. playlist from folder ----------
export function playlistAnswer(s: AskState, q: string): Answer {
  const d = s.doc
  const f = best(q, d, ['folder'])
  const folders = d.folders.filter((x) => x.scope === 'assets').map((x) => x.name)
  if (!f) return { text: `From which folder? Asset folders: ${list(folders)}.`, actions: [] }
  const assets = d.assets.filter((a) => a.folderId === f.ref.id && a.kind !== 'audio')
  if (!assets.length) return { text: `${f.name} has no video or image files to put in a playlist.`, actions: [] }
  let name = `${f.name} Playlist`
  for (let i = 2; d.playlists.some((p) => p.name === name); i++) name = `${f.name} Playlist ${i}`
  const total = assets.reduce((t, a) => t + assetDuration(a), 0)
  return {
    text: `I can create a looping playlist “${name}” with ${plural(assets.length, 'item')} (${fmtTC(total)}): ${list(assets.map((a) => a.name))}. It won’t play anywhere until you send it to a region. Nothing has been created yet.`,
    card: { title: name, badge: { tone: 'accent', label: 'Proposal' } },
    actions: [{ label: 'Create playlist', command: 'assistant.createPlaylist', args: { name, assetIds: assets.map((a) => a.id) } }],
  }
}

// ---------- 6. send source to region ----------
export function sendAnswer(s: AskState, q: string): Answer {
  const d = s.doc
  const src = best(q, d, ['asset', 'playlist', 'timeline'])
  const tgt = best(q, d, ['region', 'group'])
  if (!src) return { text: 'What should I send? Name an asset, playlist or timeline.', actions: [] }
  if (!tgt) return { text: `Where should ${src.name} go? Regions: ${list([...d.groups.map((g) => g.name), ...d.regions.filter((r) => !r.groupId).map((r) => r.name)])}.`, actions: [] }
  // dry run on a copy to tell the user what would be replaced (JSON clone: works on reactive proxies)
  const { replaced } = setFeed(JSON.parse(JSON.stringify(d)), tgt.ref as NonNullable<Parameters<typeof setFeed>[1]>, src.ref as SourceRef)
  return {
    text: `Send ${src.name} to ${tgt.name}?${replaced.length ? ` It replaces what is routed there now: ${list(replaced)}.` : ''}${previewNote(s)} Nothing has changed yet.`,
    card: { title: `${src.name} → ${tgt.name}`, badge: { tone: 'accent', label: 'Proposal' } },
    actions: [{ label: `Send to ${tgt.name}`, command: 'assistant.sendToRegion', target: src.ref, args: { picked: tgt.ref } }],
  }
}

// ---------- 7. Preview / Live ----------
const COLL_KIND: Record<string, EntityKind> = { assets: 'asset', folders: 'folder', timelines: 'timeline', playlists: 'playlist', pcs: 'pc', displays: 'display', regions: 'region', groups: 'group', mappings: 'mapping' }
export function pendingAnswer(s: AskState): Answer {
  if (s.mode === 'live' && !s.pending.length) return { text: 'Edits currently go straight to Live, so nothing is pending. Switch to Preview to prepare changes without touching the outputs.', actions: [{ label: 'Switch edits to Preview', command: 'mode.toggle' }] }
  if (!s.pending.length) return { text: 'You are in Preview and nothing has changed yet. Whatever you edit now stays off the outputs until you Take to Live.', actions: [] }
  const items = s.pending.map((k) => {
    const [coll, id] = k.split(':')
    const kind = COLL_KIND[coll]
    if (!kind) return 'Project name'
    const ref = { kind, id }
    const now = findEntity(s.doc, ref)
    const before = findEntity(s.liveDoc, ref)
    return `${(now ?? before)?.name ?? id} (${KIND_LABEL[kind]}, ${!before ? 'added' : !now ? 'deleted' : 'changed'})`
  })
  return {
    text: `${plural(items.length, 'change')} ${items.length === 1 ? 'is' : 'are'} waiting in Preview:\n${items.map((i) => `• ${i}`).join('\n')}\nTake to Live publishes ${items.length === 1 ? 'it' : 'them'} to the outputs; Discard drops ${items.length === 1 ? 'it' : 'them'}.`,
    card: { title: 'Preview', badge: { tone: 'warning', label: `${items.length} pending` } },
    actions: [{ label: 'Take to Live', command: 'live.take' }, { label: 'Discard', command: 'live.discard' }],
  }
}

// ---------- 8. how-to help ----------
const HELP: { re: RegExp; text: string; actions: AssistantAction[] }[] = [
  { re: /upload|import|add (a )?(file|media|video)|watch ?folder|nahr/, text: 'Drag files into the Asset Browser, run “Upload file…” from the command palette (⌘K), or drop them into the watch folder. New files are transcoded automatically; progress is in the Transcode panel.', actions: [{ label: 'Open Asset Browser', command: 'nav.assets' }, { label: 'Upload file…', command: 'media.upload' }] },
  { re: /replace|new version|version|update (a |the )?(file|video|asset)|vymen/, text: 'Right-click the asset and choose “Replace with new version…”, or drop the new file on it. If the new version has a different length, you decide whether following clips shift or keep their positions. Older versions stay available in Details.', actions: [{ label: 'Open Asset Browser', command: 'nav.assets' }] },
  { re: /group|span|combine|seskup/, text: 'In the Setup layout select regions in Regions & Feeds (⇧-click), right-click and group them. Content sent to a group spans all its regions left to right.', actions: [{ label: 'Go to Setup layout', command: 'ws.setup' }] },
  { re: /map|output|connect|projector|mapov/, text: 'Open the Mapping layout (⌥2) and drag from a PC output to a region. Region Selection lets you crop which part of the output shows the region. You can also ask me, e.g. “Map IMPERATOR · DP 1 to Region 1”.', actions: [{ label: 'Go to Mapping layout', command: 'ws.mapping' }] },
  { re: /preview|live|take|publish|nahled|zivě|zive/, text: 'With “Edits go to Preview” your changes stay off the outputs; the toolbar counts them and Take to Live (⌘⇧↵) publishes them all at once. With “Live”, every edit reaches the outputs immediately.', actions: [{ label: 'Switch Preview / Live', command: 'mode.toggle' }] },
  { re: /shortcut|keyboard|hotkey|key|zkratk/, text: 'Press ? for the full list. The most useful: ⌘K command palette, ⌘J assistant, ⌥1–4 layouts, ⌘Z undo, F2 rename, ⌘D duplicate.', actions: [{ label: 'Show keyboard shortcuts', command: 'help.shortcuts' }] },
]
const HELP_INTRO = 'I can explain how to upload media, replace a file with a new version, group displays, map outputs, use Preview vs Live, and the keyboard shortcuts.'

// ---------- suggested prompts from current state ----------
export function suggestPrompts(s: AskState, exclude: string[] = []): string[] {
  const out: string[] = []
  const p = s.primary
  const nm = p && findEntity(s.doc, p)?.name
  if (p && nm) {
    if (p.kind === 'pc') out.push(`What's wrong with ${nm}?`)
    else if (p.kind === 'region' || p.kind === 'group') out.push(`What's playing on ${nm}?`)
    else if (p.kind === 'asset' || p.kind === 'playlist' || p.kind === 'timeline') out.push(`Where does ${nm} play?`)
  }
  const off = s.doc.pcs.find((x) => status(s, x.id) === 'offline')
  if (off) out.push(`Why is ${off.name} offline?`)
  if (s.mode === 'preview' && s.pending.length) out.push("What's pending for Live?")
  if (Object.values(s.distribution).some((m) => Object.values(m).some((e) => e.state === 'missing'))) out.push('Which files are missing?')
  const freeOut = s.doc.pcs.flatMap((pc) => pc.outputs.map((o) => ({ pc, o }))).find(({ o }) => !s.doc.mappings.some((m) => m.outputId === o.id))
  const region = s.doc.regions.find((r) => !s.doc.mappings.some((m) => m.regionId === r.id)) ?? s.doc.regions.find((r) => !r.groupId)
  if (freeOut && region) out.push(`Map ${freeOut.pc.name} · ${freeOut.o.name} to ${region.name}`)
  const folder = s.doc.folders.find((f) => f.scope === 'assets' && s.doc.assets.filter((a) => a.folderId === f.id && a.kind !== 'audio').length >= 2)
  if (folder) out.push(`Build a playlist from ${folder.name}`)
  if (s.doc.pcs.some((x) => status(s, x.id) === 'warning')) out.push('Which devices have problems?')
  const g = s.doc.groups[0] ?? s.doc.regions[0]
  if (g) out.push(`What's playing on ${g.name}?`)
  const ex = new Set(exclude.map(norm))
  return [...new Set(out)].filter((x) => !ex.has(norm(x))).slice(0, 3)
}

// ---------- the router ----------
export function answer(q: string, s: AskState): Answer {
  const n = norm(q).trim()
  if (!n) return { text: 'Ask me about your devices, files, what plays where, mapping or playlists.', actions: [] }
  const d = s.doc
  const deictic = /\b(this|it|selected|selection|tohle|tenhle)\b/.test(n)
  const sel = deictic ? s.primary ?? null : null

  // how-to questions first ("how do I map outputs" is help, not a mapping request)
  if (/^(how|jak)\b|\bhow (do|can|to|should)\b|\bhelp\b|\bexplain\b|difference|napoved/.test(n)) {
    const h = HELP.find((x) => x.re.test(n))
    if (h) return { text: h.text, actions: h.actions }
    if (/^help\b|\bhelp\b/.test(n) || /^(how|jak)\b/.test(n)) return { text: HELP_INTRO, actions: [{ label: 'Show keyboard shortcuts', command: 'help.shortcuts' }] }
  }
  if (/pending|take (it |them |this )?to live|\bpublish|unpublished|discard|what.*\bpreview\b|\bin preview\b/.test(n)) return pendingAnswer(s)
  if (/\b(map|connect|wire|patch|namapuj|propoj)\b/.test(n)) return mapAnswer(s, q)
  if (/\b(build|make|create|new|vytvor|udelej)\b.*\bplaylist|\bplaylist\b.*\b(from|of|z)\b/.test(n)) return playlistAnswer(s, q)
  if (!/\b(what|where|which|why|co|kde)\b/.test(n) && /\b(send|put|assign|play|posli|pust)\b/.test(n)) return sendAnswer(s, q)

  const m = mentions(q, d)
  const pick = (kinds: EntityKind[]) => m.find((x) => kinds.includes(x.ref.kind))?.ref ?? (sel && kinds.includes(sel.kind) ? sel : undefined)

  if (/\bwhere\b|\bkde\b|used|pouzit/.test(n)) {
    const src = pick(['asset', 'playlist', 'timeline'])
    if (src) return whereAnswer(s, src as SourceRef)
  }
  if (/\b(what|which|co)\b.*\b(play|playing|plays|show|showing|shown|on|hraje|bezi)\b|playing on|now playing/.test(n)) {
    const r = pick(['region', 'group'])
    if (r) return playingAnswer(s, r)
    const src = pick(['asset', 'playlist', 'timeline'])
    if (src && /\b(plays|playing|shown|used)\b/.test(n) && !/\bon\b/.test(n)) return whereAnswer(s, src as SourceRef)
    if (!/\b(device|pc|problem|wrong|offline)/.test(n)) return overviewAnswer(s)
  }
  if (/missing|distribut|sync|copied|copy|transfer|\bfiles?\b|chybi|soubor/.test(n)) {
    const a = pick(['asset'])
    const pc = pick(['pc'])
    return filesAnswer(s, { assetId: a?.id, pcId: a ? undefined : pc?.id })
  }
  const pcRef = pick(['pc'])
  const disp = pick(['display'])
  if (/offline|online|wrong|problem|issue|status|\bdown\b|broken|working|health|temp|hot|overheat|restart|\bwhy\b|error|fail|device|nefunguje|proc|stav|zarizeni/.test(n) || pcRef || disp) {
    if (pcRef) return pcAnswer(s, pcRef.id)
    if (disp) {
      const dd = byId(d.displays, disp.id)!
      if (!dd.pcId) return { text: `${dd.name} isn’t connected to any PC output, so it shows nothing.`, actions: [reveal(`Show ${dd.name}`, disp)] }
      return pcAnswer(s, dd.pcId, `${dd.name} is connected to ${outName(s, dd.pcId, dd.outputId ?? '')}. `)
    }
    return problemsAnswer(s)
  }
  // a bare entity name: say the most useful thing about it
  const top = m[0]?.ref ?? sel
  if (top) {
    if (top.kind === 'region' || top.kind === 'group') return playingAnswer(s, top)
    if (top.kind === 'asset' || top.kind === 'playlist' || top.kind === 'timeline') return whereAnswer(s, top as SourceRef)
    if (top.kind === 'folder') return playlistAnswer(s, q)
  }
  return {
    text: 'I’m not sure what you mean. I can diagnose devices, find missing files, tell you what plays where, propose mappings and build playlists. Try one of these:',
    actions: [],
  }
}
