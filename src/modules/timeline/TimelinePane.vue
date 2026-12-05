<script setup lang="ts">
// Timeline editor (Figma 78:1361): layer headers, ruler with cues, clips on layers.
// Drags are previewed by moving DOM nodes directly and committed once on pointerup, so a
// drag never re-renders the clips (60 fps with ~50 clips).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { Plus, Film } from 'lucide-vue-next'
import type { Clip, EntityRef, Id, SourceRef } from '@/core/model'
import { byId, clipEnd, clipLength, fmtTC, fmtTime, sourceDuration, timelineLength, wouldCycle, wouldLoopRegion } from '@/core/resolve'
import { sourceName } from '@/core/entities'
import { assetUrl } from '@/core/media'
import { dragging, hasFiles, readDrop, type DragPayload } from '@/core/dnd'
import { getCommand, runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import EntityMenu from '@/ui/EntityMenu.vue'
import EmptyState from '@/ui/EmptyState.vue'
import IconButton from '@/ui/IconButton.vue'
import TimelineToolbar from './TimelineToolbar.vue'
import TimelineClip from './TimelineClip.vue'
import LayerHeader from './LayerHeader.vue'
import { clipsInRange, fpsOf, insertClip, moveClips, reorderLayer, replaceClipSource, resolveOverlap, roundFrame, snap, snapTargets, tickStep, trimClip } from './ops'
import { defaultLength, isMissing, HEAD, maxOut, openTimeline, PAD, playKey, ROW, setZoom, ui } from './state'
import { makeClip, newLayer, playhead, seek, stepInto } from './index'
import type { ClipLook } from './TimelineClip.vue'

const pj = useProject()
const rt = useRuntime()
const tl = computed(() => openTimeline(pj.doc))
const pps = computed(() => ui.pps || 4)
const len = computed(() => (tl.value ? timelineLength(tl.value) : 0))
const trackW = computed(() => Math.max(ui.viewW, PAD * 2 + (len.value + 30) * pps.value))
const bodyH = computed(() => ((tl.value?.layers.length ?? 0) + 1) * ROW)
const xOf = (t: number) => PAD + t * pps.value
const fps = computed(() => fpsOf(tl.value))
const tc = (t: number) => fmtTC(t, fps.value)
const previewing = computed(() => pj.mode === 'preview' && pj.pending.length > 0)

// ---------- clip presentation ----------
function look(c: Clip): ClipLook {
  if (c.source.kind !== 'asset') return isMissing(pj.doc, c.source) ? 'missing' : c.source.kind
  return byId(pj.doc.assets, c.source.id)?.kind ?? 'missing'
}
const urlOf = (c: Clip) => (c.source.kind === 'asset' ? assetUrl(byId(pj.doc.assets, c.source.id)) : undefined)
const layerIndex = computed(() => new Map(tl.value?.layers.map((l, i) => [l.id, i]) ?? []))
const layerOf = (c: Clip) => tl.value?.layers[layerIndex.value.get(c.layerId) ?? -1]
const selectedIds = computed(() => new Set(rt.selectedIds('clip')))

// ---------- ruler ----------
const step = computed(() => tickStep(pps.value, 90, fps.value))
const ticks = computed(() => {
  const n = Math.ceil((trackW.value - PAD) / pps.value / step.value)
  const frames = Math.round(step.value * fps.value) // whole frames per tick below 1 s → exact frame times
  return Array.from({ length: n + 1 }, (_, i) => (step.value < 1 ? (i * frames) / fps.value : i * step.value))
})
const minorBg = computed(() => {
  const major = step.value * pps.value, minor = step.value < 1 ? pps.value / fps.value : major / 6
  return {
    backgroundImage: `repeating-linear-gradient(90deg, var(--color-muted) 0 1px, transparent 1px ${minor}px)`,
    backgroundPosition: `${PAD}px 100%`, backgroundSize: `100% 3px`, backgroundRepeat: 'no-repeat',
  }
})
const gridBg = computed(() => ({
  backgroundImage: `repeating-linear-gradient(90deg, var(--color-grid) 0 1px, transparent 1px ${step.value * pps.value}px)`,
  backgroundPosition: `${PAD}px 0`,
}))
/** MM:SS at coarse zoom, frame timecode once the ticks are closer than a second */
const fmtTick = (t: number) => (step.value < 1 ? tc(t) : fmtTime(t))

// ---------- layout / zoom ----------
const scroller = ref<HTMLElement>()
const tracks = ref<HTMLElement>()
const headLine = ref<HTMLElement>()
const headHandle = ref<HTMLElement>()
const headLabel = ref<HTMLElement>()
const guide = ref<HTMLElement>()
const tip = ref<HTMLElement>()
let ro: ResizeObserver | undefined
onMounted(() => {
  ro = new ResizeObserver(() => {
    if (!scroller.value) return
    ui.viewW = scroller.value.clientWidth - HEAD
    if (!ui.pps && tl.value) setZoom((ui.viewW - 40) / Math.max(10, len.value))
  })
  if (scroller.value) ro.observe(scroller.value)
})
onBeforeUnmount(() => ro?.disconnect())
// keep the time under the cursor / playhead stable when zooming
let fitted = !!ui.pps
watch(pps, async (n, o) => {
  const s = scroller.value
  if (!fitted) return void (fitted = true) // the first fit isn't a user zoom
  if (!s || !o || !tl.value) return
  const t = playhead(tl.value.id).time
  const before = PAD + t * o - s.scrollLeft
  await nextTick()
  s.scrollLeft = PAD + t * n - before
})
function onWheel(e: WheelEvent) {
  if (!(e.ctrlKey || e.metaKey)) return
  e.preventDefault()
  setZoom(pps.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15))
}

// ---------- playhead: imperative so playback doesn't re-render the pane ----------
watchEffect(() => {
  if (!tl.value) return
  const s = rt.playState(playKey(tl.value.id))
  if (s.time < 0) { s.time = 0; s.playing = false } // J (reverse) stops at 0
  const px = xOf(s.time)
  if (headLine.value) headLine.value.style.transform = `translateX(${px}px)`
  if (headHandle.value) headHandle.value.style.transform = `translateX(${px}px)`
  if (headLabel.value) headLabel.value.textContent = tc(s.time)
  const sc = scroller.value
  if (s.playing && sc && !drag && (px > sc.scrollLeft + ui.viewW - 24 || px < sc.scrollLeft)) sc.scrollLeft = Math.max(0, px - 80)
})

// ---------- reveal(): open the clip's / cue's / layer's timeline and scroll it into view ----------
watch(() => rt.revealTick, async () => {
  const r = rt.primary
  if (!r || !['clip', 'cue', 'layer', 'timeline'].includes(r.kind)) return
  const owner = r.kind === 'timeline' ? byId(pj.doc.timelines, r.id) : pj.doc.timelines.find((t) => (r.kind === 'clip' ? t.clips : r.kind === 'cue' ? t.cues : t.layers).some((x) => x.id === r.id))
  if (owner && owner.id !== tl.value?.id) rt.openTimeline = [owner.id]
  await nextTick()
  const t = r.kind === 'clip' ? byId(owner?.clips ?? [], r.id)?.start : r.kind === 'cue' ? byId(owner?.cues ?? [], r.id)?.time : undefined
  const sc = scroller.value
  if (sc && t != null && (xOf(t) < sc.scrollLeft || xOf(t) > sc.scrollLeft + ui.viewW - 40)) sc.scrollLeft = Math.max(0, xOf(t) - 80)
  const row = r.kind === 'clip' ? layerIndex.value.get(byId(owner?.clips ?? [], r.id)?.layerId ?? '') : r.kind === 'layer' ? layerIndex.value.get(r.id) : undefined
  if (sc && row != null) sc.scrollTop = Math.max(0, Math.min(sc.scrollTop, row * ROW), (row + 1) * ROW + 32 - sc.clientHeight)
})

// ---------- pointer helpers ----------
const pt = (e: { clientX: number; clientY: number }) => {
  const r = tracks.value!.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}
const SNAP_PX = 8
function showGuide(t: number | null, text?: string, at?: { x: number; y: number }) {
  if (guide.value) { guide.value.style.display = t == null ? 'none' : 'block'; if (t != null) guide.value.style.transform = `translateX(${xOf(t)}px)` }
  if (tip.value) {
    tip.value.style.display = text ? 'block' : 'none'
    if (text && at) { tip.value.textContent = text; tip.value.style.transform = `translate(${at.x + 12}px, ${at.y - 28}px)` }
  }
}
let drag: null | { kind: string } = null
const clipEl = (id: Id) => tracks.value?.querySelector<HTMLElement>(`[data-clip="${id}"]`)

// ---------- clip move / trim ----------
/** the pointerdown handlers preventDefault() (no text selection while dragging), which also stops the browser
 *  from moving focus: a search field typed in before would keep it and swallow S / Delete / Space */
function releaseTextFocus() {
  const a = document.activeElement as HTMLElement | null
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) a.blur()
}

function onTracksDown(e: PointerEvent) {
  if (e.button !== 0 || !tl.value) return
  releaseTextFocus()
  const t = e.target as HTMLElement
  const el = t.closest<HTMLElement>('[data-clip]')
  if (el) clipDown(e, el.dataset.clip!, t.closest<HTMLElement>('[data-edge]')?.dataset.edge as 'in' | 'out' | undefined)
  else if (!t.closest('[data-cue]')) marqueeDown(e)
}

function clipDown(e: PointerEvent, id: Id, edge?: 'in' | 'out') {
  const T = tl.value!
  const c = byId(T.clips, id)
  if (!c) return
  const ref_: EntityRef = { kind: 'clip', id }
  const mod = e.metaKey || e.ctrlKey
  const wasSelected = rt.isSelected('clip', id)
  if (e.shiftKey) rt.select(ref_, 'add')
  else if (mod) { rt.select(ref_, 'toggle'); if (wasSelected) return }
  else if (!wasSelected) rt.select(ref_)
  if (layerOf(c)?.locked) return
  e.preventDefault()
  const locked = new Set(T.layers.filter((l) => l.locked).map((l) => l.id))
  const ids = edge ? [id] : T.clips.filter((x) => selectedIds.value.has(x.id) && !locked.has(x.layerId)).map((x) => x.id)
  if (!ids.includes(id)) ids.push(id)
  const moving = ids.map((i) => byId(T.clips, i)!).filter(Boolean)
  const els = ids.map(clipEl).filter(Boolean) as HTMLElement[]
  const targets = ui.snap ? [...snapTargets(T, ids), playhead(T.id).time] : []
  const mOut = maxOut(pj.doc, c)
  const p0 = pt(e)
  const minStart = Math.min(...moving.map((x) => x.start))
  const rows = moving.map((x) => layerIndex.value.get(x.layerId) ?? 0)
  let moved = false, dt = 0, dLayer = 0, snapped = false
  const alt = e.altKey
  const preview = { ...c }
  const cap = window
  drag = { kind: edge ? 'trim' : 'move' }

  const move = (ev: PointerEvent) => {
    const p = pt(ev)
    if (!moved && Math.hypot(p.x - p0.x, p.y - p0.y) < 3) return
    moved = true
    dt = (p.x - p0.x) / pps.value
    if (edge) {
      const edgeT = edge === 'in' ? c.start : clipEnd(c)
      const d = ev.altKey ? null : snap([edgeT + dt], targets, SNAP_PX / pps.value)
      snapped = d != null
      if (d != null) dt += d
      Object.assign(preview, { start: c.start, in: c.in, out: c.out })
      trimClip(preview, edge, dt, mOut, fps.value)
      els[0].style.left = xOf(preview.start) + 'px'
      els[0].style.width = clipLength(preview) * pps.value + 'px'
      const at = edge === 'in' ? preview.start : clipEnd(preview)
      showGuide(snapped ? at : null, `${edge === 'in' ? 'In' : 'Out'} ${tc(at)} · ${tc(clipLength(preview))}`, p)
    } else {
      const vals = moving.flatMap((x) => [x.start + dt, clipEnd(x) + dt])
      const d = ev.altKey && !alt ? null : snap(vals, targets, SNAP_PX / pps.value)
      snapped = d != null
      if (d != null) dt += d
      dt = Math.max(dt, -minStart)
      dLayer = Math.round((p.y - p0.y) / ROW)
      dLayer = Math.max(-Math.min(...rows), Math.min(T.layers.length - 1 - Math.max(...rows), dLayer))
      for (const el of els) { el.style.transform = `translate(${dt * pps.value}px, ${dLayer * ROW}px)`; el.style.zIndex = '5'; if (alt) el.style.opacity = '0.75' }
      showGuide(snapped ? (vals.map((v) => v + (d ?? 0)).find((v) => targets.some((t) => Math.abs(t - v) < 1e-6)) ?? null) : null, `${alt ? 'Copy · ' : ''}${tc(c.start + dt)}${dLayer ? ` · layer ${(rows[0] + dLayer) + 1}` : ''}`, p)
    }
  }
  const up = () => {
    cap.removeEventListener('pointermove', move)
    cap.removeEventListener('pointerup', up)
    cap.removeEventListener('pointercancel', up)
    drag = null
    showGuide(null)
    for (const el of els) { el.style.transform = ''; el.style.zIndex = ''; el.style.opacity = '' }
    if (edge) { els[0].style.left = xOf(c.start) + 'px'; els[0].style.width = clipLength(c) * pps.value + 'px' }
    if (!moved) { if (!e.shiftKey && !mod && selectedIds.value.size > 1) rt.select(ref_); return }
    if (!snapped) dt = roundFrame(dt, fps.value)
    const tid = T.id
    if (edge) {
      pj.commit(`Trim ${c.name}`, (d) => { const x = byId(byId(d.timelines, tid)!.clips, id); if (x) { trimClip(x, edge, dt, mOut, fps.value); resolveOverlap(byId(d.timelines, tid)!, id) } })
    } else if (alt) {
      let copies: Id[] = []
      pj.commit(`Duplicate ${moving.length > 1 ? moving.length + ' clips' : c.name}`, (d) => {
        const dtl = byId(d.timelines, tid)!
        const cs = moving.map((x) => ({ ...JSON.parse(JSON.stringify(x)), id: `c_${Math.random().toString(36).slice(2, 9)}` }) as Clip)
        copies = cs.map((x) => x.id)
        dtl.clips.push(...cs)
        moveClips(dtl, copies, dt, dLayer)
      })
      rt.selection = copies.map((x): EntityRef => ({ kind: 'clip', id: x }))
    } else if (dt || dLayer) {
      pj.commit(`Move ${moving.length > 1 ? moving.length + ' clips' : c.name}`, (d) => moveClips(byId(d.timelines, tid)!, ids, dt, dLayer))
    }
  }
  cap.addEventListener('pointermove', move)
  cap.addEventListener('pointerup', up)
  cap.addEventListener('pointercancel', up)
}

function onDblClick(e: MouseEvent) {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-clip]')
  const c = el && byId(tl.value?.clips ?? [], el.dataset.clip)
  if (c && c.source.kind !== 'asset') stepInto(c)
}

// ---------- marquee ----------
const marquee = ref<{ x: number; y: number; w: number; h: number } | null>(null)
function marqueeDown(e: PointerEvent) {
  const T = tl.value!
  const p0 = pt(e)
  const additive = e.shiftKey || e.metaKey || e.ctrlKey
  const base = additive ? rt.selection.filter((s) => s.kind === 'clip') : []
  let moved = false
  const cap = window
  const move = (ev: PointerEvent) => {
    const p = pt(ev)
    if (!moved && Math.hypot(p.x - p0.x, p.y - p0.y) < 4) return
    moved = true
    const x = Math.min(p.x, p0.x), y = Math.min(p.y, p0.y), w = Math.abs(p.x - p0.x), h = Math.abs(p.y - p0.y)
    marquee.value = { x, y, w, h }
    const ids = clipsInRange(T, (x - PAD) / pps.value, (x + w - PAD) / pps.value, Math.floor(y / ROW), Math.floor((y + h) / ROW))
    rt.selection = [...base.filter((s) => !ids.includes(s.id)), ...ids.map((id): EntityRef => ({ kind: 'clip', id }))]
  }
  const up = () => {
    cap.removeEventListener('pointermove', move)
    cap.removeEventListener('pointerup', up)
    marquee.value = null
    if (!moved && !additive) rt.select({ kind: 'timeline', id: T.id })
  }
  cap.addEventListener('pointermove', move)
  cap.addEventListener('pointerup', up)
}

// ---------- ruler scrub & cue drag ----------
function onRulerDown(e: PointerEvent) {
  if (e.button !== 0 || !tl.value) return
  releaseTextFocus()
  const T = tl.value
  const cueEl = (e.target as HTMLElement).closest<HTMLElement>('[data-cue]')
  if (cueEl) return cueDown(e, cueEl)
  const el = e.currentTarget as HTMLElement
  const targets = ui.snap ? snapTargets(T) : []
  const at = (ev: PointerEvent) => {
    let t = (ev.clientX - el.getBoundingClientRect().left - PAD) / pps.value
    const d = ev.shiftKey ? null : snap([t], targets, 6 / pps.value)
    if (d != null) t += d
    seek(T.id, t)
  }
  at(e)
  el.setPointerCapture(e.pointerId)
  const up = () => { el.removeEventListener('pointermove', at); el.removeEventListener('pointerup', up) }
  el.addEventListener('pointermove', at)
  el.addEventListener('pointerup', up)
}
function cueDown(e: PointerEvent, el: HTMLElement) {
  const T = tl.value!
  const q = byId(T.cues, el.dataset.cue)
  if (!q) return
  rt.select({ kind: 'cue', id: q.id })
  const x0 = e.clientX
  const lines = [el, tracks.value?.querySelector<HTMLElement>(`[data-cue-line="${q.id}"]`)].filter(Boolean) as HTMLElement[]
  const targets = ui.snap ? [...snapTargets(T).filter((t) => t !== q.time), playhead(T.id).time] : []
  let t = q.time
  el.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => {
    t = Math.max(0, q.time + (ev.clientX - x0) / pps.value)
    const d = snap([t], targets, SNAP_PX / pps.value)
    t = d != null ? t + d : roundFrame(t, fps.value)
    for (const l of lines) l.style.left = xOf(t) + 'px'
  }
  const up = () => {
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
    for (const l of lines) l.style.left = ''
    if (t !== q.time) pj.commit(`Move cue ${q.name}`, (d) => { const x = byId(byId(d.timelines, T.id)?.cues ?? [], q.id); if (x) x.time = t })
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
}

// ---------- drop: sources become clips (playlists / timelines = precomps) ----------
const dropHint = ref<{ x: number; row: number; w: number; name: string } | null>(null)
function dropPos(e: DragEvent) {
  const p = pt(e)
  let t = Math.max(0, (p.x - PAD) / pps.value)
  if (ui.snap && tl.value) { const d = snap([t], [...snapTargets(tl.value), playhead(tl.value.id).time], SNAP_PX / pps.value); if (d != null) t += d }
  return { t: roundFrame(t, fps.value), row: Math.max(0, Math.min(tl.value?.layers.length ?? 0, Math.floor(p.y / ROW))) }
}
/** what a drag puts on the timeline: sources, or regions (their live output, like a Watchout virtual display) */
function sourcesOf(p: DragPayload | null): SourceRef[] {
  if (p?.type === 'entities') return p.refs.length && p.refs.every((r) => r.kind === 'region') ? p.refs.map((r): SourceRef => ({ kind: 'region', id: r.id })) : []
  if (p?.type !== 'source') return []
  const refs = (p.refs ?? []).filter((r) => r.kind === 'asset' || r.kind === 'playlist' || r.kind === 'timeline') as SourceRef[]
  return refs.length ? refs : [p.source]
}
const payloadSources = () => sourcesOf(dragging.value)
/** a clip under the cursor that one dropped source replaces (Shift = insert / overwrite as before); not on locked layers */
function replaceTarget(e: DragEvent, count: number): Clip | undefined {
  if (e.shiftKey || count !== 1) return
  const c = byId(tl.value?.clips ?? [], (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-clip]')?.dataset.clip)
  return c && !layerOf(c)?.locked ? c : undefined
}
const replaceHint = ref<{ x: number; row: number; w: number; name: string } | null>(null)
function onDragOver(e: DragEvent) {
  const srcs = payloadSources()
  if (!srcs.length && !hasFiles(e)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  const over = replaceTarget(e, srcs.length || (e.dataTransfer?.items.length ?? 0))
  replaceHint.value = over ? { x: xOf(over.start), row: layerIndex.value.get(over.layerId) ?? 0, w: clipLength(over) * pps.value, name: srcs.length ? sourceName(pj.doc, srcs[0]) : 'the dropped file' } : null
  if (over) return void (dropHint.value = null)
  const { t, row } = dropPos(e)
  const total = srcs.reduce((s, x) => s + (sourceDuration(pj.doc, x) || 10), 0) || 10
  dropHint.value = { x: xOf(t), row, w: total * pps.value, name: srcs.length ? srcs.map((s) => sourceName(pj.doc, s)).join(', ') : 'Upload files' }
}
async function onDrop(e: DragEvent) {
  dropHint.value = replaceHint.value = null
  if (!tl.value) return
  e.preventDefault()
  const { t, row } = dropPos(e)
  const p = readDrop(e)
  const srcs = sourcesOf(p)
  if (srcs.length) {
    const over = replaceTarget(e, srcs.length)
    return over ? replaceClip(over.id, srcs[0]) : placeSources(srcs, t, row, e.shiftKey)
  }
  if (!p && hasFiles(e) && getCommand('media.upload')) {
    const files = [...(e.dataTransfer?.files ?? [])]
    const over = replaceTarget(e, files.length)
    if (over) return runCommand('media.upload', null, { files, done: (ids: Id[]) => ids[0] && replaceClip(over.id, { kind: 'asset', id: ids[0] }) })
    // ponytail: the media module owns upload; we place whatever assets it added by the time it returns
    const before = new Set(pj.doc.assets.map((a) => a.id))
    await runCommand('media.upload', null, { files, timelineId: tl.value.id, time: t })
    const added = pj.doc.assets.filter((a) => !before.has(a.id)).map((a): SourceRef => ({ kind: 'asset', id: a.id }))
    if (added.length) placeSources(added, t, row, false)
  }
}
/** false (with an error toast) if `s` inside the open timeline would contain itself (or a region its own output) */
function nestable(s: SourceRef, layerId: Id | null = null) {
  const T = tl.value!
  if (wouldLoopRegion(pj.doc, T.id, layerId, s)) {
    rt.toast({ kind: 'error', title: `Can't show ${sourceName(pj.doc, s)} here`, body: `This layer feeds ${sourceName(pj.doc, s)} itself, so its output would loop back into it. Put the clip on a layer routed to another region.` })
    return false
  }
  if (!wouldCycle(pj.doc, T.id, s)) return true
  rt.toast({ kind: 'error', title: `Can't put ${sourceName(pj.doc, s)} inside ${T.name}`, body: s.id === T.id ? 'A timeline cannot contain itself.' : `${sourceName(pj.doc, s)} already contains ${T.name}, so this would loop forever.` })
  return false
}
/** drop on a clip: the clip keeps its place and look, and plays `s` instead */
function replaceClip(id: Id, s: SourceRef) {
  const T = tl.value!, c = byId(T.clips, id)
  if (!c || !nestable(s, c.layerId)) return
  const from = c.name, to = sourceName(pj.doc, s)
  pj.commit(`Replace ${from} with ${to}`, (d) => { replaceClipSource(byId(d.timelines, T.id)!, id, s, sourceName(d, s), maxOut(d, { ...c, source: s })) })
  rt.select({ kind: 'clip', id })
  rt.toast({ kind: 'success', title: `Replaced ${from} with ${to}`, action: { label: 'Undo', run: () => pj.undo() } })
}
function placeSources(srcs: SourceRef[], t: number, row: number, ripple: boolean) {
  const T = tl.value!
  const ok = srcs.filter((s) => nestable(s, T.layers[row]?.id ?? null))
  if (!ok.length) return
  if (T.layers[row]?.locked) return void rt.toast({ kind: 'warning', title: `Layer ${T.layers[row].name} is locked`, body: 'Unlock it to add clips.' })
  const ids: Id[] = []
  pj.commit(`Add ${ok.length > 1 ? ok.length + ' clips' : sourceName(pj.doc, ok[0])}`, (d) => {
    const dtl = byId(d.timelines, T.id)!
    const layer = dtl.layers[row] ?? newLayer(dtl)
    let at = t
    for (const s of ok) {
      const c = makeClip(sourceName(d, s), s, layer.id, at, defaultLengthOf(s))
      insertClip(dtl, c, ripple)
      ids.push(c.id)
      at += clipLength(c)
    }
  })
  rt.selection = ids.map((id): EntityRef => ({ kind: 'clip', id }))
}
const defaultLengthOf = (s: SourceRef) => defaultLength(pj.doc, s)

// ---------- layer reorder (HTML5 drag of the header's name row) ----------
const layerDrop = ref<number | null>(null)
const draggingLayer = computed(() => dragging.value?.type === 'entities' && dragging.value.refs[0]?.kind === 'layer')
function onHeadersOver(e: DragEvent) {
  if (!draggingLayer.value) return
  e.preventDefault()
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  layerDrop.value = Math.max(0, Math.min(tl.value?.layers.length ?? 0, Math.round((e.clientY - r.top) / ROW)))
}
function onHeadersDrop(e: DragEvent) {
  const to = layerDrop.value
  layerDrop.value = null
  const p = readDrop(e)
  if (p?.type !== 'entities' || to == null || !tl.value) return
  const id = p.refs[0].id, T = tl.value
  if (!T.layers.some((l) => l.id === id)) return
  pj.commit(`Reorder ${byId(T.layers, id)?.name}`, (d) => reorderLayer(byId(d.timelines, T.id)!, id, to))
}

const cueColor = (c?: string) => c ?? 'var(--color-warning)'
</script>

<template>
  <div data-testid="timeline-pane" :class="['flex h-full flex-col bg-bg text-fg', previewing && 'border-t-2 border-warning']" @pointerdown.capture="rt.focusedPanel = 'timeline'">
    <EmptyState v-if="!tl" title="No timeline open" hint="Create one with + New timeline in the Timelines browser.">
      <template #icon><Film :size="20" class="mb-1 text-fg-muted" /></template>
    </EmptyState>
    <template v-else>
      <TimelineToolbar :tl="tl" />
      <div ref="scroller" class="relative min-h-0 flex-1 overflow-auto mx-4 mb-2" @wheel="onWheel">
        <div class="relative" :style="{ width: HEAD + trackW + 'px', minHeight: '100%' }">
          <!-- ruler -->
          <div class="sticky top-0 z-20 flex h-8 border-b border-muted bg-bg">
            <div class="sticky left-0 z-10 flex w-[240px] shrink-0 items-center justify-between border-r border-muted bg-bg pl-3 pr-2">
              <span class="text-sm text-fg-muted">Layers</span>
              <IconButton title="Add layer" data-testid="timeline-add-layer-head" @click="runCommand('timeline.addLayer', { kind: 'timeline', id: tl.id })"><Plus :size="14" /></IconButton>
            </div>
            <div class="relative h-8 shrink-0 cursor-text" :style="{ width: trackW + 'px', ...minorBg }" title="Click or drag to move the playhead" @pointerdown="onRulerDown">
              <template v-for="t in ticks" :key="t">
                <span class="pointer-events-none absolute bottom-0 h-2.5 w-px bg-fg-muted/60" :style="{ left: xOf(t) + 'px' }" />
                <span data-testid="ruler-tick" class="pointer-events-none absolute top-1 text-sm text-fg-muted tabular" :style="{ left: xOf(t) + 'px' }">{{ fmtTick(t) }}</span>
              </template>
              <EntityMenu v-for="q in tl.cues" :key="q.id" :entity="{ kind: 'cue', id: q.id }">
                <div :data-testid="`cue-${q.id}`" :data-cue="q.id" :title="`${q.name} · ${tc(q.time)}${q.action && q.action !== 'none' ? ' · ' + q.action : ''} — drag to move`"
                  :class="['absolute bottom-0 z-[3] flex h-4 -translate-x-[1px] cursor-ew-resize items-center gap-1 rounded-r-xs pl-1 pr-1.5 text-sm font-strong text-black', rt.isSelected('cue', q.id) && 'outline outline-1 outline-white']"
                  :style="{ left: xOf(q.time) + 'px', background: cueColor(q.color) }" @dblclick.stop="seek(tl.id, q.time)">
                  <span class="max-w-24 truncate">{{ q.name }}</span>
                </div>
              </EntityMenu>
              <div ref="headHandle" class="pointer-events-none absolute left-0 top-1 z-[4]">
                <span ref="headLabel" data-testid="timeline-playhead-label" class="-translate-x-1/2 block rounded-xs bg-accent px-1 py-px text-sm font-strong text-white tabular" />
              </div>
            </div>
          </div>
          <!-- body -->
          <div class="flex">
            <div class="sticky left-0 z-10 w-[240px] shrink-0 border-r border-muted bg-bg" :style="{ minHeight: bodyH + 'px' }" @dragover="onHeadersOver" @dragleave="layerDrop = null" @drop="onHeadersDrop">
              <LayerHeader v-for="(l, i) in tl.layers" :key="l.id" :layer="l" :index="i" :tl-id="tl.id" />
              <div v-if="layerDrop != null" class="pointer-events-none absolute inset-x-0 h-0.5 bg-accent" :style="{ top: layerDrop * ROW - 1 + 'px' }" />
              <div class="flex h-16 items-center px-3 text-sm text-fg-muted/70">Drop media below the last layer to add a layer</div>
            </div>
            <div ref="tracks" class="relative shrink-0 touch-none" :style="{ width: trackW + 'px', height: bodyH + 'px', ...gridBg }"
              @pointerdown="onTracksDown" @dblclick="onDblClick" @dragover="onDragOver" @dragleave="dropHint = replaceHint = null" @drop="onDrop">
              <div v-for="(l, i) in tl.layers" :key="l.id" :class="['pointer-events-none absolute inset-x-0 border-b border-muted', !l.visible && 'bg-black/20', l.locked && 'bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--color-grid)_6px_8px)]']" :style="{ top: i * ROW + 'px', height: ROW + 'px' }" />
              <div v-for="q in tl.cues" :key="q.id" :data-cue-line="q.id" class="pointer-events-none absolute inset-y-0 w-px opacity-60" :style="{ left: xOf(q.time) + 'px', background: cueColor(q.color) }" />
              <TimelineClip v-for="c in tl.clips" :key="c.id" :clip="c" :pps="pps" :top="(layerIndex.get(c.layerId) ?? 0) * ROW" :look="look(c)"
                :selected="selectedIds.has(c.id)" :locked="!!layerOf(c)?.locked" :hidden="layerOf(c)?.visible === false" :url="urlOf(c)"
                :src-dur="sourceDuration(pj.doc, c.source)" />
              <div v-if="dropHint" class="pointer-events-none absolute z-[6] flex h-12 items-center rounded-sm border-2 border-dashed border-accent bg-accent-subtle px-2 text-md text-accent"
                :style="{ left: dropHint.x + 'px', top: dropHint.row * ROW + 8 + 'px', width: Math.max(60, dropHint.w) + 'px' }">
                <span class="truncate">{{ dropHint.row >= tl.layers.length ? 'New layer · ' : '' }}{{ dropHint.name }}</span>
              </div>
              <div v-if="replaceHint" data-testid="clip-replace-hint" class="pointer-events-none absolute z-[6] flex h-12 items-center rounded-sm bg-accent/30 px-2 text-md font-strong text-white outline outline-2 outline-accent"
                :style="{ left: replaceHint.x + 'px', top: replaceHint.row * ROW + 8 + 'px', width: Math.max(60, replaceHint.w) + 'px' }">
                <span class="truncate">Replace with {{ replaceHint.name }}</span>
              </div>
              <div v-if="marquee" class="pointer-events-none absolute z-[6] border border-accent bg-accent-subtle" :style="{ left: marquee.x + 'px', top: marquee.y + 'px', width: marquee.w + 'px', height: marquee.h + 'px' }" />
              <div ref="guide" class="pointer-events-none absolute inset-y-0 left-0 z-[7] hidden w-px bg-warning" />
              <div ref="tip" class="pointer-events-none absolute left-0 top-0 z-[8] hidden whitespace-nowrap rounded-xs bg-surface px-1.5 py-0.5 text-sm tabular shadow-lg border border-muted" />
              <div ref="headLine" data-testid="timeline-playhead" class="pointer-events-none absolute inset-y-0 left-0 z-[4] w-0.5 -ml-px bg-accent" />
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
