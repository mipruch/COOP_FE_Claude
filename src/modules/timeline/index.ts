// timeline module entry: every timeline / timelines-browser action is a command here, so the
// toolbar buttons, shortcuts, context menus and the palette share one code path.
import {
  ArrowDownToLine, ArrowUpFromLine, Clipboard, ClipboardPaste, Copy, Eye, Flag, Gauge, Layers, ListPlus, Lock, Magnet, Pause,
  Play, Plus, Radio, Repeat, Rows3, Scissors, SkipBack, SkipForward, Target, Trash2, ZoomIn, ZoomOut, Maximize2, FolderSearch,
  ListVideo, Film, FastForward, Rewind, CornerLeftUp, CornerRightDown, Square, MonitorPlay,
} from 'lucide-vue-next'
import { defineCommands, type CommandCtx, registerSelectAll } from '@/core/commands'
import type { Clip, EntityRef, Id, Layer, PlaybackMode, Timeline } from '@/core/model'
import { identity, uid } from '@/core/model'
import { byId, clipEnd, timelineLength, wouldLoopRegion } from '@/core/resolve'
import { setLayerTarget, sourceName, targetName } from '@/core/entities'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { targets } from '@/shell/coreCommands'
import { ensurePanel, reveal } from '@/shell/dock'
import {
  cueAfter, cueBefore, cuesCrossed, fpsOf, moveClips, resolveOverlap, pasteClips, rippleDelete, roundFrame, splitClip, trimTo,
} from './ops'
import { clipboard, defaultLength, maxOut, openTimeline, playKey, setZoom, timelineOfClip, timelineOfCue, timelineOfLayer, ui } from './state'

const LAYER_COLORS = ['#548AFF', '#A178FF', '#2EC4A6', '#FFE054', '#FF6FB0', '#F0524F', '#4ADE80']

// ---------- helpers shared with the pane ----------
export function playhead(tlId: Id) { return useRuntime().playState(playKey(tlId)) }
export function seek(tlId: Id, t: number) {
  const tl = byId(useProject().doc.timelines, tlId)
  playhead(tlId).time = Math.max(0, Math.min(roundFrame(t, fpsOf(tl)), tl ? timelineLength(tl) : t))
}

/** route a layer and tell the user what lost its feed (one owner per region, ch. 6.2) */
export function setTarget(tlId: Id, layerId: Id, target: Layer['target']) {
  const pj = useProject(), rt = useRuntime()
  let replaced: string[] = []
  const layer = byId(byId(pj.doc.timelines, tlId)?.layers ?? [], layerId)
  pj.commit(`Route ${layer?.name ?? 'layer'} to ${targetName(pj.doc, target)}`, (d) => { replaced = setLayerTarget(d, tlId, layerId, target).replaced })
  // entries read "<region>: <source>"; drop the prefix when it is the target itself ("TV was fed by Lobby Loop")
  const name = targetName(pj.doc, target)
  const what = replaced.map((r) => (r.startsWith(`${name}: `) ? r.slice(name.length + 2) : r))
  if (replaced.length) rt.toast({ kind: 'warning', title: `${name} was fed by ${what.join(', ')} — replaced`, action: { label: 'Undo', run: () => pj.undo() } })
}

export function newLayer(tl: Timeline, at = tl.layers.length): Layer {
  const l: Layer = { id: uid('l'), name: `Layer ${tl.layers.length + 1}`, color: LAYER_COLORS[tl.layers.length % LAYER_COLORS.length], target: null, opacity: 1, volume: 1, visible: true, locked: false }
  tl.layers.splice(at, 0, l)
  return l
}

/** make a clip for a source (asset / playlist / timeline precomp) */
export function makeClip(name: string, source: Clip['source'], layerId: Id, start: number, length: number): Clip {
  return { id: uid('c'), layerId, name, source, start, in: 0, out: length, speed: 1, mode: 'once', transform: identity(), opacity: 1, blend: 'normal', volume: 1 }
}

/** step into a precomp clip: timelines open in place, playlists in the Playlist panel, a region output shows its region */
export function stepInto(clip: Clip) {
  const rt = useRuntime()
  if (clip.source.kind === 'timeline') { rt.openTimeline.push(clip.source.id); rt.select({ kind: 'timeline', id: clip.source.id }) }
  else if (clip.source.kind === 'playlist') { rt.openPlaylist = clip.source.id; reveal({ kind: 'playlist', id: clip.source.id }, { panel: 'playlist' }) }
  else if (clip.source.kind === 'region') reveal({ kind: 'region', id: clip.source.id }, { panel: 'regions' })
}
export function openTimelineById(id: Id) {
  const rt = useRuntime()
  rt.openTimeline = [id]
  ensurePanel('timeline')
}
export function openPlaylistById(id: Id) {
  useRuntime().openPlaylist = id
  ensurePanel('playlist')
}

// ---------- selection helpers ----------
/** selected (or right-clicked) clips of the open timeline that are not on a locked layer */
function selClips(ctx: CommandCtx, tl: Timeline | undefined): Clip[] {
  if (!tl) return []
  const ids = targets(ctx, ['clip']).map((r) => r.id)
  const locked = new Set(tl.layers.filter((l) => l.locked).map((l) => l.id))
  return tl.clips.filter((c) => ids.includes(c.id) && !locked.has(c.layerId))
}
/** timeline the command acts on: the target clip's / layer's / cue's, else the open one */
function tlFor(ctx: CommandCtx): Timeline | undefined {
  const doc = useProject().doc, t = ctx.target
  if (t?.kind === 'clip') return timelineOfClip(doc, t.id)
  if (t?.kind === 'layer') return timelineOfLayer(doc, t.id)
  if (t?.kind === 'cue') return timelineOfCue(doc, t.id)
  if (t?.kind === 'timeline') return byId(doc.timelines, t.id)
  return openTimeline(doc)
}
const label = (cs: Clip[]) => (cs.length === 1 ? cs[0].name : `${cs.length} clips`)
/** run an edit on the commit draft's copy of the timeline */
function edit(name: string, tlId: Id, fn: (tl: Timeline) => void, coalesce?: string) {
  useProject().commit(name, (d) => { const tl = byId(d.timelines, tlId); if (tl) fn(tl) }, coalesce ? { coalesce } : {})
}

export function register() {
  const pj = useProject()
  const rt = useRuntime()
  const open = () => openTimeline(pj.doc)
  const ph = () => { const tl = open(); return tl ? playhead(tl.id) : null }

  /** ← → steps one frame of the timeline's fps; `big` = 1 s */
  function step(dir: 1 | -1, big = false) {
    return (ctx: CommandCtx) => {
      const tl = open()
      if (!tl) return
      const sec = dir * (big ? 1 : 1 / fpsOf(tl))
      const cs = selClips(ctx, tl)
      if (cs.length) edit(`Nudge ${label(cs)}`, tl.id, (t) => moveClips(t, cs.map((c) => c.id), sec), 'timeline-nudge')
      else seek(tl.id, playhead(tl.id).time + sec)
    }
  }
  function shuttle(dir: 1 | -1) {
    const s = ph()
    if (!s) return
    s.rate = s.playing && Math.sign(s.rate) === dir ? Math.max(-8, Math.min(8, s.rate * 2)) : dir
    s.playing = true
  }
  function addCue(tl: Timeline, t: number) {
    const id = uid('q')
    edit('Add cue', tl.id, (d) => { d.cues.push({ id, name: `Cue ${d.cues.length + 1}`, time: roundFrame(t, fpsOf(d)) }) })
    rt.select({ kind: 'cue', id })
  }

  registerSelectAll('timeline', () => open()?.clips.map((x): EntityRef => ({ kind: 'clip', id: x.id })) ?? [])
  registerSelectAll('timelines', () => [
    ...pj.doc.timelines.map((x): EntityRef => ({ kind: 'timeline', id: x.id })), ...pj.doc.playlists.map((x): EntityRef => ({ kind: 'playlist', id: x.id }))])

  defineCommands([
    // ---- transport ----
    { id: 'timeline.play', title: () => (ph()?.playing ? 'Pause timeline' : 'Play timeline'), group: 'Playback', icon: Play, shortcut: 'space', scope: ['timeline', 'canvas'],
      run: () => { const s = ph(); if (s) { s.rate = 1; s.playing = !s.playing } } },
    { id: 'timeline.toStart', title: 'Go to start', group: 'Playback', icon: SkipBack, shortcut: 'home', scope: 'timeline', run: () => { const tl = open(); if (tl) seek(tl.id, 0) } },
    { id: 'timeline.toEnd', title: 'Go to end', group: 'Playback', icon: SkipForward, shortcut: 'end', scope: 'timeline', run: () => { const tl = open(); if (tl) seek(tl.id, timelineLength(tl)) } },
    { id: 'timeline.prevCue', title: 'Previous cue', group: 'Playback', icon: SkipBack, shortcut: 'arrowup', scope: 'timeline',
      run: () => { const tl = open(); if (tl) seek(tl.id, cueBefore(tl, playhead(tl.id).time)?.time ?? 0) } },
    { id: 'timeline.nextCue', title: 'Next cue', group: 'Playback', icon: SkipForward, shortcut: 'arrowdown', scope: 'timeline',
      run: () => { const tl = open(); const q = tl && cueAfter(tl, playhead(tl.id).time); if (tl && q) seek(tl.id, q.time) } },
    { id: 'timeline.shuttleBack', title: 'Play backwards (J)', group: 'Playback', icon: Rewind, shortcut: 'j', scope: 'timeline', run: () => shuttle(-1) },
    { id: 'timeline.stop', title: 'Pause (K)', group: 'Playback', icon: Pause, shortcut: 'k', scope: 'timeline', run: () => { const s = ph(); if (s) { s.playing = false; s.rate = 1 } } },
    { id: 'timeline.shuttleFwd', title: 'Play forwards (L)', group: 'Playback', icon: FastForward, shortcut: 'l', scope: 'timeline', run: () => shuttle(1) },
    { id: 'timeline.loop', title: (c) => ((tlFor(c)?.loop ? 'Turn off loop' : 'Loop timeline')), group: 'Playback', icon: Repeat, contexts: ['timeline'], menuSection: 2,
      run: (c) => { const tl = tlFor(c); if (tl) edit(tl.loop ? `Loop off – ${tl.name}` : `Loop ${tl.name}`, tl.id, (t) => { t.loop = !t.loop }) } },
    { id: 'timeline.left', title: 'Nudge left / previous frame', group: 'Edit', shortcut: 'arrowleft', scope: 'timeline', hidden: true, run: step(-1) },
    { id: 'timeline.right', title: 'Nudge right / next frame', group: 'Edit', shortcut: 'arrowright', scope: 'timeline', hidden: true, run: step(1) },
    { id: 'timeline.leftBig', title: 'Nudge left 1 s', group: 'Edit', shortcut: 'shift+arrowleft', scope: 'timeline', hidden: true, run: step(-1, true) },
    { id: 'timeline.rightBig', title: 'Nudge right 1 s', group: 'Edit', shortcut: 'shift+arrowright', scope: 'timeline', hidden: true, run: step(1, true) },

    // ---- view ----
    { id: 'timeline.zoomIn', title: 'Zoom in timeline', group: 'View', icon: ZoomIn, shortcut: 'mod+plus', scope: 'timeline', run: () => { setZoom((ui.pps || 4) * 1.5) } },
    { id: 'timeline.zoomOut', title: 'Zoom out timeline', group: 'View', icon: ZoomOut, shortcut: 'mod+minus', scope: 'timeline', run: () => { setZoom((ui.pps || 4) / 1.5) } },
    { id: 'timeline.zoomFit', title: 'Fit timeline to window', group: 'View', icon: Maximize2, shortcut: 'shift+z', scope: 'timeline',
      run: () => { const tl = open(); if (tl) setZoom((ui.viewW - 40) / Math.max(10, timelineLength(tl))) } },
    { id: 'timeline.snap', title: () => (ui.snap ? 'Turn snapping off' : 'Turn snapping on'), group: 'View', icon: Magnet, shortcut: 'n', scope: 'timeline', run: () => { ui.snap = !ui.snap } },

    // ---- structure ----
    { id: 'timeline.addLayer', title: 'Add layer', group: 'Edit', icon: Rows3, contexts: ['timeline'], menuSection: 2,
      run: (c) => { const tl = tlFor(c); if (tl) edit('Add layer', tl.id, (t) => { newLayer(t) }) } },
    { id: 'timeline.addLayerAbove', title: 'Add layer above', group: 'Edit', icon: ArrowUpFromLine, contexts: ['layer'], menuSection: 2, hidden: true,
      run: (c) => { const tl = tlFor(c); if (tl && c.target) edit('Add layer', tl.id, (t) => { newLayer(t, t.layers.findIndex((l) => l.id === c.target!.id)) }) } },
    { id: 'timeline.addLayerBelow', title: 'Add layer below', group: 'Edit', icon: ArrowDownToLine, contexts: ['layer'], menuSection: 2, hidden: true,
      run: (c) => { const tl = tlFor(c); if (tl && c.target) edit('Add layer', tl.id, (t) => { newLayer(t, t.layers.findIndex((l) => l.id === c.target!.id) + 1) }) } },
    { id: 'timeline.addCue', title: 'Add cue at playhead', group: 'Edit', icon: Flag, shortcut: 'm', scope: 'timeline', contexts: ['clip', 'timeline', 'layer'], menuSection: 2,
      run: (c) => { const tl = tlFor(c); if (tl) addCue(tl, (c.args?.time as number | undefined) ?? playhead(tl.id).time) } },
    { id: 'timeline.cueGo', title: 'Go to cue', group: 'Playback', icon: Play, contexts: ['cue'], menuSection: 2, hidden: true,
      run: (c) => { const tl = tlFor(c); const q = tl && byId(tl.cues, c.target?.id); if (tl && q) seek(tl.id, q.time) } },

    // ---- clip edits ----
    { id: 'timeline.split', title: 'Split at playhead', group: 'Edit', icon: Scissors, shortcut: ['s', 'mod+b'], scope: 'timeline', contexts: ['clip'], menuSection: 2,
      run: (c) => {
        const tl = tlFor(c)
        if (!tl) return
        const t = playhead(tl.id).time
        const locked = new Set(tl.layers.filter((l) => l.locked).map((l) => l.id))
        // nothing selected → cut every clip under the playhead (like a razor across all layers)
        let cs = selClips(c, tl)
        if (!cs.length && !c.target) cs = tl.clips.filter((x) => !locked.has(x.layerId))
        cs = cs.filter((x) => t > x.start && t < clipEnd(x))
        if (!cs.length) return void rt.toast({ kind: 'info', title: 'Move the playhead over a clip to split it', timeout: 2500 })
        edit(`Split ${label(cs)}`, tl.id, (d) => { for (const x of cs) splitClip(d, x.id, t) })
      } },
    { id: 'timeline.rippleDelete', title: 'Ripple delete', hint: 'Delete and close the gap', group: 'Edit', icon: Trash2, shortcut: 'shift+delete', scope: 'timeline', contexts: ['clip'], menuSection: 8, danger: true,
      when: (c) => !!c.target && c.target.kind === 'clip',
      run: (c) => {
        const tl = tlFor(c), cs = selClips(c, tl)
        if (!tl || !cs.length) return
        edit(`Ripple delete ${label(cs)}`, tl.id, (d) => rippleDelete(d, cs.map((x) => x.id)))
        rt.select(null)
        rt.toast({ kind: 'info', title: `Deleted ${label(cs)} and closed the gap`, action: { label: 'Undo', run: () => pj.undo() } })
      } },
    { id: 'timeline.trimStart', title: 'Trim clip start to playhead', group: 'Edit', shortcut: 'q', scope: 'timeline', hidden: true,
      run: (c) => {
        const tl = open(); if (!tl) return
        const t = playhead(tl.id).time, cs = selClips(c, tl).filter((x) => t > x.start && t < clipEnd(x))
        if (cs.length) edit(`Trim ${label(cs)}`, tl.id, (d) => { for (const x of cs) { const y = byId(d.clips, x.id); if (y) trimTo(y, 'in', t, maxOut(pj.doc, y), fpsOf(d)) } })
      } },
    { id: 'timeline.trimEnd', title: 'Trim clip end to playhead', group: 'Edit', shortcut: 'w', scope: 'timeline', hidden: true,
      run: (c) => {
        const tl = open(); if (!tl) return
        const t = playhead(tl.id).time, cs = selClips(c, tl).filter((x) => t > x.start && t < clipEnd(x))
        if (cs.length) edit(`Trim ${label(cs)}`, tl.id, (d) => { for (const x of cs) { const y = byId(d.clips, x.id); if (y) trimTo(y, 'out', t, maxOut(pj.doc, y), fpsOf(d)) } })
      } },
    { id: 'timeline.copy', title: 'Copy clips', group: 'Edit', icon: Copy, shortcut: 'mod+c', scope: 'timeline', hidden: true,
      run: (c) => { const cs = selClips(c, open()); if (cs.length) { clipboard.clips = JSON.parse(JSON.stringify(cs)); rt.toast({ kind: 'info', title: `Copied ${label(cs)}`, timeout: 1500 }) } } },
    { id: 'timeline.cut', title: 'Cut clips', group: 'Edit', icon: Clipboard, shortcut: 'mod+x', scope: 'timeline', hidden: true,
      run: (c) => {
        const tl = open(), cs = selClips(c, tl)
        if (!tl || !cs.length) return
        clipboard.clips = JSON.parse(JSON.stringify(cs))
        edit(`Cut ${label(cs)}`, tl.id, (d) => { d.clips = d.clips.filter((x) => !cs.some((y) => y.id === x.id)) })
        rt.select(null)
      } },
    { id: 'timeline.paste', title: 'Paste clips at playhead', group: 'Edit', icon: ClipboardPaste, shortcut: 'mod+v', scope: 'timeline', hidden: true,
      when: () => clipboard.clips.length > 0,
      run: () => {
        const tl = open(); if (!tl) return
        let ids: Id[] = []
        edit(`Paste ${label(clipboard.clips)}`, tl.id, (d) => { const l = d.layers[0] ?? newLayer(d); ids = pasteClips(d, clipboard.clips, playhead(tl.id).time, l.id) })
        rt.selection = ids.map((id): EntityRef => ({ kind: 'clip', id }))
      } },
    { id: 'timeline.stepInto', title: 'Step into', hint: 'Open the nested playlist / timeline', group: 'Navigation', icon: CornerRightDown, shortcut: 'mod+arrowdown', scope: 'timeline', contexts: ['clip'], menuSection: 1,
      when: (c) => { const tl = tlFor(c); const x = tl && c.target?.kind === 'clip' ? byId(tl.clips, c.target.id) : undefined; return !!x && x.source.kind !== 'asset' },
      run: (c) => { const x = byId(tlFor(c)?.clips ?? [], c.target?.id); if (x) stepInto(x) } },
    { id: 'timeline.stepOut', title: 'Step out to parent timeline', group: 'Navigation', icon: CornerLeftUp, shortcut: 'mod+arrowup', scope: 'timeline',
      when: () => rt.openTimeline.length > 1, run: () => { rt.openTimeline.pop() } },
    { id: 'timeline.mode', title: 'Playback mode', group: 'Edit', icon: Repeat, contexts: ['clip'], menuSection: 4, hidden: true,
      choices: (c) => { const cs = selClips(c, tlFor(c)); return ([['once', 'Once & Hold'], ['loop', 'Loop'], ['pingpong', 'Ping-Pong']] as const).map(([id, l]) => ({ id, label: l, checked: cs.every((x) => x.mode === id) })) },
      run: (c) => {
        const tl = tlFor(c), cs = selClips(c, tl), m = c.args?.choice as PlaybackMode | undefined
        if (tl && m && cs.length) edit(`Set ${label(cs)} to ${m}`, tl.id, (d) => { for (const x of cs) { const y = byId(d.clips, x.id); if (y) { y.mode = m; if (m === 'once') y.out = Math.min(y.out, maxOut(pj.doc, y)) } } })
      } },
    { id: 'timeline.speed', title: 'Speed', group: 'Edit', icon: Gauge, contexts: ['clip'], menuSection: 4, hidden: true,
      choices: (c) => { const cs = selClips(c, tlFor(c)); return [0.25, 0.5, 1, 1.5, 2, 4].map((v) => ({ id: String(v), label: `${v}×`, checked: cs.every((x) => x.speed === v) })) },
      run: (c) => {
        const tl = tlFor(c), cs = selClips(c, tl), v = Number(c.args?.choice)
        if (tl && v > 0 && cs.length) edit(`Speed ${v}× – ${label(cs)}`, tl.id, (d) => { for (const x of cs) { const y = byId(d.clips, x.id); if (y) y.speed = v } for (const x of cs) resolveOverlap(d, x.id, cs.map((y) => y.id)) })
      } },
    { id: 'timeline.moveToLayer', title: 'Move to layer', group: 'Edit', icon: Layers, contexts: ['clip'], menuSection: 4, hidden: true,
      choices: (c) => (tlFor(c)?.layers ?? []).map((l, i) => ({ id: l.id, label: `${i + 1}  ${l.name}`, checked: selClips(c, tlFor(c)).every((x) => x.layerId === l.id) })),
      run: (c) => {
        const tl = tlFor(c), cs = selClips(c, tl), lid = c.args?.choice as Id
        if (!tl || !lid || !cs.length) return
        const from = tl.layers.findIndex((l) => l.id === cs[0].layerId), to = tl.layers.findIndex((l) => l.id === lid)
        edit(`Move ${label(cs)} to ${byId(tl.layers, lid)?.name}`, tl.id, (d) => moveClips(d, cs.map((x) => x.id), 0, to - from))
      } },
    { id: 'timeline.addRegionOutput', title: (c) => `Add output to ${open()?.name ?? 'timeline'}`, hint: 'Use what the region shows as a clip on a new layer (live)', group: 'Edit', icon: MonitorPlay,
      contexts: ['region'], menuSection: 3, when: (c) => !!open() && c.target?.kind === 'region',
      run: (c) => {
        const tl = open()
        const rs = targets(c, ['region']).filter((r) => byId(pj.doc.regions, r.id))
        if (!tl || !rs.length) return
        const srcs = rs.map((r) => ({ kind: 'region' as const, id: r.id })).filter((s) => !wouldLoopRegion(pj.doc, tl.id, null, s))
        if (srcs.length < rs.length) rt.toast({ kind: 'error', title: `${tl.name} already feeds that region`, body: 'Its output would loop back into itself.' })
        if (!srcs.length) return
        const t = playhead(tl.id).time, ids: Id[] = []
        edit(`Add ${srcs.map((s) => sourceName(pj.doc, s)).join(', ')} output`, tl.id, (d) => {
          for (const s of srcs) {
            const l = newLayer(d, 0)
            l.name = `${sourceName(pj.doc, s)} output`
            const x = makeClip(sourceName(pj.doc, s), s, l.id, t, defaultLength(pj.doc, s))
            d.clips.push(x)
            ids.push(x.id)
          }
        })
        openTimelineById(tl.id)
        rt.selection = ids.map((id): EntityRef => ({ kind: 'clip', id }))
        rt.toast({ kind: 'success', title: `Added as a clip on ${tl.name}`, body: 'Route the new layer to the region that should show it (e.g. a wall), then place copies in Canvas › Media.', action: { label: 'Undo', run: () => pj.undo() } })
      } },
    { id: 'timeline.revealSource', title: 'Reveal source in browser', group: 'Navigation', icon: FolderSearch, contexts: ['clip'], menuSection: 3, hidden: true,
      run: (c) => {
        const x = byId(tlFor(c)?.clips ?? [], c.target?.id)
        if (!x) return
        if (x.source.kind === 'asset') {
          if (!byId(pj.doc.assets, x.source.id)) return void rt.toast({ kind: 'error', title: 'The source of this clip was deleted', body: 'Drop another asset on the clip’s layer or delete the clip.' })
          reveal({ kind: 'asset', id: x.source.id }, { panel: 'assets' })
        } else reveal({ kind: x.source.kind, id: x.source.id }, { panel: x.source.kind === 'region' ? 'regions' : 'timelines' })
      } },

    // ---- layers ----
    { id: 'timeline.layerTarget', title: 'Set target', group: 'Mapping', icon: Target, contexts: ['layer'], menuSection: 3, hidden: true,
      choices: (c) => {
        const l = byId(tlFor(c)?.layers ?? [], c.target?.id)
        const is = (k: string, id: Id) => l?.target?.kind === k && l.target.id === id
        return [{ id: 'none', label: 'No target', checked: !l?.target },
          ...pj.doc.groups.map((g) => ({ id: `group:${g.id}`, label: g.name, hint: 'Region Group', checked: is('group', g.id) })),
          ...pj.doc.regions.map((r) => ({ id: `region:${r.id}`, label: r.name, hint: `${r.width}×${r.height}`, checked: is('region', r.id) }))]
      },
      run: (c) => {
        const tl = tlFor(c), ch = c.args?.choice as string | undefined
        if (!tl || !c.target || !ch) return
        const [kind, id] = ch.split(':') as ['region' | 'group', Id]
        setTarget(tl.id, c.target.id, ch === 'none' ? null : { kind, id })
      } },
    { id: 'timeline.layerMute', title: (c) => (byId(tlFor(c)?.layers ?? [], c.target?.id)?.visible === false ? 'Show layer' : 'Mute layer (hide)'), group: 'Edit', icon: Eye, contexts: ['layer'], menuSection: 4, hidden: true,
      run: (c) => { const tl = tlFor(c); if (tl && c.target) edit('Toggle layer visibility', tl.id, (d) => { const l = byId(d.layers, c.target!.id); if (l) l.visible = !l.visible }) } },
    { id: 'timeline.layerLock', title: (c) => (byId(tlFor(c)?.layers ?? [], c.target?.id)?.locked ? 'Unlock layer' : 'Lock layer'), group: 'Edit', icon: Lock, contexts: ['layer'], menuSection: 4, hidden: true,
      run: (c) => { const tl = tlFor(c); if (tl && c.target) edit('Toggle layer lock', tl.id, (d) => { const l = byId(d.layers, c.target!.id); if (l) l.locked = !l.locked }) } },

    // ---- timelines & playlists browser ----
    { id: 'timeline.new', title: 'New timeline', group: 'Actions', icon: Plus, shortcut: 'mod+shift+t',
      run: () => {
        const id = uid('tl')
        pj.commit('New timeline', (d) => { const tl: Timeline = { id, name: `Timeline ${d.timelines.length + 1}`, duration: 60, loop: false, fps: 25, layers: [], clips: [], cues: [] }; newLayer(tl); d.timelines.push(tl) })
        openTimelineById(id)
        rt.select({ kind: 'timeline', id })
        setTimeout(() => (rt.renaming = { kind: 'timeline', id }), 50)
      } },
    { id: 'playlist.new', title: 'New playlist', group: 'Actions', icon: ListPlus, shortcut: 'mod+shift+n',
      run: () => {
        const id = uid('pl')
        pj.commit('New playlist', (d) => { d.playlists.push({ id, name: `Playlist ${d.playlists.length + 1}`, items: [], loop: true }) })
        rt.select({ kind: 'playlist', id })
        openPlaylistById(id)
        setTimeout(() => (rt.renaming = { kind: 'playlist', id }), 50)
      } },
    { id: 'timeline.open', title: 'Open in Timeline', group: 'Navigation', icon: Film, contexts: ['timeline'], menuSection: 1, hidden: true,
      run: (c) => { if (c.target) openTimelineById(c.target.id) } },
    { id: 'timelines.openPlaylist', title: 'Open in Playlist', group: 'Navigation', icon: ListVideo, menuSection: 1, hidden: true, // ponytail: menu entry comes from playlist.open
      run: (c) => { if (c.target) openPlaylistById(c.target.id) } },
    { id: 'timeline.setShow', title: 'Set as show timeline', hint: 'The LIVE pill reports this timeline', group: 'Actions', icon: Radio, contexts: ['timeline'], menuSection: 2,
      when: (c) => !!tlFor(c) && tlFor(c)!.id !== rt.showTimelineId,
      run: (c) => { const tl = tlFor(c); if (tl) { rt.showTimelineId = tl.id; rt.toast({ kind: 'success', title: `${tl.name} is now the show timeline`, timeout: 2000 }) } } },
    { id: 'timelines.stopAll', title: 'Stop all timelines and playlists', group: 'Playback', icon: Square,
      run: () => { for (const [k, s] of Object.entries(rt.play)) if (k.startsWith('timeline:') || k.startsWith('playlist:')) s.playing = false } },
  ])

  // ---- cue actions: run when playback crosses a cue on the live document ----
  const prev: Record<string, number> = {}
  const tick = () => {
    for (const tl of pj.liveDoc.timelines) {
      const s = rt.play[playKey(tl.id)]
      if (!s) continue
      const was = prev[tl.id] ?? s.time
      prev[tl.id] = s.time
      if (!s.playing || s.rate <= 0) continue
      for (const q of cuesCrossed(tl, was, s.time)) {
        if (q.action === 'jump') { s.time = q.jumpTo ?? 0; prev[tl.id] = s.time; break }
        if (q.action === 'stop') { s.playing = false; s.time = 0; prev[tl.id] = 0; break }
        if (q.action === 'pause') { s.playing = false; s.time = q.time; break }
      }
    }
    requestAnimationFrame(tick)
  }
  if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(tick)
}
