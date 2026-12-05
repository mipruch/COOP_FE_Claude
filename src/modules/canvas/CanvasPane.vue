<script setup lang="ts">
// Canvas (Figma 78:2107, Preview variant 185:6180): regions, groups and displays with their live content.
// Front 2D board by default, 3D room on V. Media | Regions decides what the gizmo edits.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { Group, Maximize, Monitor, Move, Plus, Radio, RotateCw, Scaling, Ungroup } from 'lucide-vue-next'
import type { EntityRef, Id, SourceRef } from '@/core/model'
import { byId, fmtTime, resolveSignal, type RegionSignal } from '@/core/resolve'
import { findEntity, setFeed, sourceName } from '@/core/entities'
import { getCommand, registerSelectAll, runCommand, shortcutLabel } from '@/core/commands'
import { dragging, hasFiles, readDrop, type DragPayload } from '@/core/dnd'
import { setTarget } from '@/modules/timeline'
import { timelineOfLayer } from '@/modules/timeline/state'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import EntityMenu from '@/ui/EntityMenu.vue'
import Segment from '@/ui/Segment.vue'
import Button from '@/ui/Button.vue'
import IconButton from '@/ui/IconButton.vue'
import Pill from '@/ui/Pill.vue'
import { CanvasEngine, type Hit } from './engine'
import { addToTargetLayer } from './ops'
import { ui } from './state'

const pj = useProject()
const rt = useRuntime()
const root = ref<HTMLElement>()
const host = ref<HTMLElement>()
let engine: CanvasEngine | null = null
const zoomPct = ref<number | null>(null)

const doc = computed(() => (ui.live ? pj.liveDoc : pj.doc))
const showPreview = computed(() => pj.mode === 'preview' && pj.pending.length > 0 && !ui.live)
const selRegions = computed(() => rt.selection.filter((s) => s.kind === 'region').length)
const primaryGroup = computed(() => (rt.primary?.kind === 'group' ? rt.primary : null))

// ---------- labels (Vue renders content, the engine places them every frame) ----------
const signal = computed(() => resolveSignal(pj.liveDoc, rt.pcStatus))
function shortWarn(s: RegionSignal | undefined): string {
  if (!s) return 'Not live yet'
  const off = s.warnings.find((w) => / is (offline|booting)$/.test(w))
  if (off) return off.replace(/ is (offline|booting)$/, ' $1')
  if (!s.outputs.length) return s.usedBy.length ? '' : 'Not mapped'
  if (!s.hasContent) return 'No content'
  return s.warnings[0] ?? 'Not live'
}
interface Label { key: string; id: Id; ref: EntityRef; name: string; kind: string; live: boolean; warn: string; member: boolean }
const labels = computed<Label[]>(() => {
  const d = doc.value, sig = signal.value.regions
  const out: Label[] = []
  for (const g of d.groups) {
    const ms = g.regionIds.map((id) => sig[id])
    const bad = ms.filter((m) => !m?.live)
    out.push({ key: `group:${g.id}`, id: g.id, ref: { kind: 'group', id: g.id }, name: g.name, kind: 'Region Group', member: false,
      live: ms.length > 0 && !bad.length, warn: !bad.length ? '' : bad.length === ms.length ? shortWarn(bad[0]) : `${bad.length} of ${ms.length} not live` })
  }
  for (const r of d.regions) {
    const s = sig[r.id]
    // a region whose output is used on others (a virtual display) says where it is shown
    const on = !s?.outputs.length && s?.usedBy.length ? `shown on ${s.usedBy.map((id) => byId(d.regions, id)?.name).join(', ')}` : ''
    out.push({ key: `region:${r.id}`, id: r.id, ref: { kind: 'region', id: r.id }, name: r.name, kind: on, member: !!r.groupId, live: !!s?.live, warn: s?.live ? '' : shortWarn(s) })
  }
  return out
})
const memberLabelsShown = (l: Label) => {
  if (!l.member) return true
  const gid = byId(doc.value.regions, l.id)?.groupId
  return ui.mode === 'regions' || rt.isSelected('region', l.id) || (!!gid && rt.isSelected('group', gid)) || engine?.hover?.regionId === l.id
}
const labelEls = new Map<string, HTMLElement>()
const setEl = (key: string) => (el: unknown) => { if (el) labelEls.set(key, el as HTMLElement); else labelEls.delete(key) }

// ---------- Identify (devices module sets rt.pcs[id].identifyUntil) ----------
const now = ref(Date.now())
let identTimer: ReturnType<typeof setInterval> | undefined
watch(() => Object.values(rt.pcs).map((p) => p.identifyUntil ?? 0).join(), () => {
  now.value = Date.now()
  engine?.requestRender()
  if (identTimer) return
  identTimer = setInterval(() => {
    now.value = Date.now()
    if (!Object.values(rt.pcs).some((p) => (p.identifyUntil ?? 0) > now.value)) { clearInterval(identTimer); identTimer = undefined }
  }, 250)
}, { immediate: true })
const identify = computed(() => {
  const d = doc.value, out: { key: string; ref: EntityRef; n: number }[] = []
  for (const pc of d.pcs) {
    if ((rt.pcs[pc.id]?.identifyUntil ?? 0) <= now.value) continue
    pc.outputs.forEach((o, i) => {
      for (const m of d.mappings) if (m.pcId === pc.id && m.outputId === o.id) out.push({ key: `i-r-${m.id}`, ref: { kind: 'region', id: m.regionId }, n: i + 1 })
      for (const disp of d.displays) if (disp.pcId === pc.id && disp.outputId === o.id) out.push({ key: `i-d-${disp.id}`, ref: { kind: 'display', id: disp.id }, n: i + 1 })
    })
  }
  return out
})

function place() {
  if (!engine) return
  for (const l of labels.value) {
    const el = labelEls.get(l.key)
    if (!el) continue
    const w = engine.anchor(l.ref, 'tl')
    const p = w && engine.toScreen(w)
    el.style.visibility = p ? '' : 'hidden'
    // labels never run past their region's right edge (small zoom / narrow members): the name truncates first
    const r = p && l.ref.kind !== 'display' ? engine.anchor(l.ref, 'tr') : null
    const q = r && engine.toScreen(r)
    el.style.maxWidth = p && q ? `${Math.max(0, Math.hypot(q.x - p.x, q.y - p.y) - (l.member ? 8 : 0))}px` : ''
    if (p) el.style.transform = l.member ? `translate(${p.x + 4}px, ${p.y + 4}px)` : `translate(${p.x}px, ${p.y - 3}px) translateY(-100%)`
    el.style.opacity = memberLabelsShown(l) ? '1' : '0'
  }
  for (const it of identify.value) {
    const el = labelEls.get(it.key)
    const w = el && engine.anchor(it.ref, 'c')
    const p = w && engine.toScreen(w)
    if (el) el.style.transform = p ? `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)` : 'translate(-9999px, 0)'
  }
}

// ---------- pointer: select, hover, move, marquee, pan ----------
// Media mode only sees content (clips' media), Regions mode only surfaces: picking, hover, drag and marquee alike.
// Left-drag on an object moves it (Shift: one axis, ⌘/Ctrl: no snapping); on empty space it draws a marquee.
const space = ref(false)
let hovering = false
const hoverMovable = ref(false)
function setHover(v: boolean) {
  hovering = v
  if (!v) { space.value = false; hoverMovable.value = false; if (engine?.hover) { engine.hover = null; engine.requestRender() } }
}
let down: { x: number; y: number; button: number; pan: boolean; gizmo: boolean; hit: Hit | null; act: null | 'move' | 'marquee'; base: EntityRef[] } | null = null
const marquee = ref<{ x: number; y: number; w: number; h: number } | null>(null)

const lockedMsg = () => rt.toast({ kind: 'info', title: 'Regions are locked in Live output', body: 'Media edits here go on air. Turn off Live output to edit regions.', timeout: 2500 })
/** what the pointer is over for the current mode (null = nothing selectable there) */
function under(e: { clientX: number; clientY: number }): Hit | null {
  if (!engine) return null
  return ui.mode === 'media' ? engine.pickMedia(e.clientX, e.clientY) : engine.pick(e.clientX, e.clientY)
}
/** what a left-drag starting here moves (Live output locks regions, so a drag there draws a marquee) */
function movable(e: { clientX: number; clientY: number }): Hit | null {
  const h = under(e)
  if (!h || (ui.live && ui.mode === 'regions')) return null
  return h.ref.kind === 'clip' ? h : { ref: resolveHit(h, false)!, regionId: h.regionId }
}

function resolveHit(hit: Hit | null, drill: boolean): EntityRef | null {
  if (!hit) return null
  if (hit.ref.kind === 'region') {
    const gid = byId(doc.value.regions, hit.ref.id)?.groupId
    // first click on a group member selects the group (Figma-like); a second click / double-click drills in
    const inside = gid && (rt.isSelected('group', gid) || doc.value.regions.some((m) => m.groupId === gid && rt.isSelected('region', m.id)))
    if (gid && !inside && !drill) return { kind: 'group', id: gid }
  }
  return hit.ref
}
function select(e: PointerEvent | MouseEvent, drill = false) {
  if (!engine) return
  const how = e.shiftKey ? 'add' : e.metaKey || e.ctrlKey ? 'toggle' : 'replace'
  const hit = under(e)
  if (hit?.ref.kind === 'clip') engine.mediaRegion = hit.regionId ?? null
  const ref = hit?.ref.kind === 'clip' ? hit.ref : resolveHit(hit, drill)
  if (ref) rt.select(ref, how)
  else if (how === 'replace') rt.select(null)
}
// in the 3D room a left-drag orbits; one that starts on a movable object moves it instead
function onPointerDownCapture(e: PointerEvent) {
  if (engine?.view === '3d' && e.button === 0 && !space.value && host.value?.contains(e.target as Node) && !engine.gizmoActive && movable(e)) engine.holdOrbit(true)
}
function onPointerDown(e: PointerEvent) {
  root.value?.focus({ preventScroll: true })
  rt.focusedPanel = 'canvas'
  const pan = e.button === 1 || (e.button === 0 && space.value)
  const gizmo = !!engine?.gizmoActive
  const hit = e.button === 0 && !pan && !gizmo ? movable(e) : null
  down = { x: e.clientX, y: e.clientY, button: e.button, pan, gizmo, hit, act: null, base: [...rt.selection] }
  if (pan && engine?.view === '2d') { e.preventDefault(); (e.target as Element).setPointerCapture?.(e.pointerId) }
  else if (e.button === 0 && !pan && !gizmo && (hit || engine?.view === '2d')) root.value?.setPointerCapture(e.pointerId)
}
function startMove(e: PointerEvent, hit: Hit) {
  if (!engine) return false
  if (!rt.isSelected(hit.ref.kind, hit.ref.id)) rt.select(hit.ref, e.shiftKey ? 'add' : 'replace')
  if (hit.ref.kind === 'clip') engine.mediaRegion = hit.regionId ?? null
  const refs = hit.ref.kind === 'clip' ? [] : rt.selection.filter((s) => ['region', 'group', 'display'].includes(s.kind))
  return engine.moveStart(hit, refs, down!.x, down!.y)
}
function updateMarquee(e: PointerEvent) {
  if (!engine || !down) return
  const r = root.value!.getBoundingClientRect()
  const x0 = down.x - r.left, y0 = down.y - r.top, x1 = e.clientX - r.left, y1 = e.clientY - r.top
  marquee.value = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }
  const hits = engine.marquee({ minX: Math.min(x0, x1), maxX: Math.max(x0, x1), minY: Math.min(y0, y1), maxY: Math.max(y0, y1) }, ui.mode)
  const base = e.shiftKey ? down.base : []
  const next = [...base, ...hits.filter((h) => !base.some((b) => b.kind === h.kind && b.id === h.id))]
  const key = (rs: EntityRef[]) => rs.map((r) => `${r.kind}:${r.id}`).join()
  if (key(next) !== key(rt.selection)) rt.selection = next // only on change: selection drives Details / timeline highlights
  if (ui.mode === 'media') engine.mediaRegion = null
}
let hoverRaf = 0
function onPointerMove(e: PointerEvent) {
  if (!engine) return
  engine.noSnap = e.metaKey || e.ctrlKey
  if (down?.pan) { if (space.value) spacePanned = true; engine.pan(e.movementX, e.movementY); return }
  if (down && down.button === 0 && !down.gizmo) {
    if (!down.act) {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4) return
      if (down.hit) { if (!startMove(e, down.hit)) return; down.act = 'move' }
      else if (engine.view === '2d') down.act = 'marquee'
      else return
    }
    if (down.act === 'move') engine.moveTo(e.clientX, e.clientY, e.shiftKey, e.metaKey || e.ctrlKey)
    else updateMarquee(e)
    return
  }
  if (down || hoverRaf) return
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0
    if (!engine || down) return
    const h = under(e)
    hoverMovable.value = !!h && !(ui.live && ui.mode === 'regions')
    if (h?.ref.id !== engine.hover?.ref.id || h?.regionId !== engine.hover?.regionId) { engine.hover = h; engine.requestRender() }
  })
}
function onPointerUp(e: PointerEvent) {
  const d = down
  down = null
  engine?.holdOrbit(false)
  if (d?.act === 'move') engine?.moveEnd()
  marquee.value = null
  if (!d || d.act || d.pan || d.gizmo || d.button !== 0) return
  if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return
  select(e)
}
function onWheel(e: WheelEvent) {
  if (!engine || engine.view !== '2d') return
  e.preventDefault()
  const r = host.value!.getBoundingClientRect()
  engine.zoomBy(e.clientX - r.left, e.clientY - r.top, Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)))
}
// Space over the canvas: held = Space+drag pan (Figma), tapped = play/pause (the same command as the global shortcut).
let spacePanned = false
// In Live output, region-changing keys (delete, rename, duplicate, group, cut/paste) are swallowed for regions/groups.
function onKey(e: KeyboardEvent) {
  if (pop.open && e.key === 'Escape') { if (e.type === 'keydown') pop.open = false; e.preventDefault(); e.stopPropagation(); return }
  const t = e.target as HTMLElement | null
  if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA'].includes(t.tagName))) return
  if (e.type === 'keydown' && ui.live && rt.focusedPanel === 'canvas' && rt.selection.some((s) => s.kind === 'region' || s.kind === 'group')
    && (['Delete', 'Backspace', 'F2'].includes(e.key) || ((e.metaKey || e.ctrlKey) && ['d', 'g', 'x', 'v'].includes(e.key.toLowerCase())))) {
    e.preventDefault(); e.stopPropagation(); lockedMsg(); return
  }
  if (e.code !== 'Space' || !hovering) return
  // over the canvas Space is ours: held = pan, tapped (released without panning) = play/pause
  e.preventDefault(); e.stopPropagation()
  if (e.repeat) return
  if (e.type === 'keydown') { space.value = true; spacePanned = false; return }
  space.value = false
  if (!spacePanned) void runCommand('timeline.play')
}

// ---------- right-click: menu for the object under the pointer (its clip in Media mode) ----------
const menuEntity = shallowRef<EntityRef | null>(null)
let replaying = false
async function onContextMenu(e: MouseEvent) {
  if (replaying || !engine) return
  e.preventDefault(); e.stopPropagation()
  const hit = under(e)
  const ref = hit?.ref.kind === 'clip' ? hit.ref : resolveHit(hit, false)
  if (!ref) return
  if (ui.live && ref.kind !== 'clip') { rt.select(ref); return lockedMsg() } // regions are locked: no menu of region edits
  if (!rt.isSelected(ref.kind, ref.id)) rt.select(ref)
  menuEntity.value = ref
  await nextTick()
  // re-dispatch to the menu trigger now that it is keyed to this object
  replaying = true
  host.value?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, button: 2 }))
  replaying = false
}

// ---------- drop to assign (UC3) ----------
const pop = reactive({ open: false, x: 0, y: 0, regionId: '' as Id, groupId: null as Id | null, to: 'region' as 'region' | 'group', source: null as SourceRef | null })
// a timeline layer dragged by its header routes that layer to the region / group it is dropped on
const layerOf = (p: DragPayload | null) => (p?.type === 'entities' && p.refs[0]?.kind === 'layer' ? p.refs[0] : null)
/** layer drop target: like a click, a group member stands for its group (Alt: the member itself) */
function layerTarget(e: DragEvent) {
  const h = engine?.pick(e.clientX, e.clientY)
  return h?.ref.kind === 'region' ? (resolveHit(h, e.altKey) as { kind: 'region' | 'group'; id: Id }) : null
}
function onDragOver(e: DragEvent) {
  const layer = layerOf(dragging.value)
  if (!engine || ui.live || !(layer || dragging.value?.type === 'source' || hasFiles(e))) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  const id = (layer ? layerTarget(e)?.id : engine.pick(e.clientX, e.clientY)?.regionId) ?? null
  if (id !== engine.drop) { engine.drop = id; engine.requestRender() }
}
function onDragLeave(e: DragEvent) {
  if (engine && !root.value?.contains(e.relatedTarget as Node)) { engine.drop = null; engine.requestRender() }
}
async function onDrop(e: DragEvent) {
  if (!engine || ui.live) return
  e.preventDefault()
  const rid = engine.pick(e.clientX, e.clientY)?.regionId
  engine.drop = null
  engine.requestRender()
  const files = hasFiles(e) ? [...(e.dataTransfer?.files ?? [])] : []
  const payload = readDrop(e)
  const layer = layerOf(payload)
  if (layer) {
    const target = layerTarget(e), tl = byId(pj.doc.timelines, layer.parentId ?? '') ?? timelineOfLayer(pj.doc, layer.id)
    if (target && tl) setTarget(tl.id, layer.id, target)
    else rt.toast({ kind: 'info', title: 'Drop the layer onto a region or group to route it there', timeout: 2500 })
    return
  }
  if (!rid) { rt.toast({ kind: 'info', title: 'Drop onto a region to assign content', timeout: 2500 }); return }
  let source: SourceRef | null = payload?.type === 'source' ? payload.source : null
  if (!source && files.length && getCommand('media.upload')) {
    const ids = await new Promise<Id[]>((done) => void runCommand('media.upload', null, { files, done }))
    if (ids[0]) source = { kind: 'asset', id: ids[0] }
  }
  if (!source) return
  const r = root.value!.getBoundingClientRect()
  const gid = byId(pj.doc.regions, rid)?.groupId ?? null
  Object.assign(pop, { open: true, x: Math.min(e.clientX - r.left, r.width - 272), y: Math.min(e.clientY - r.top, r.height - 150), regionId: rid, groupId: gid, to: gid ? 'group' : 'region', source })
}
const popTarget = computed(() => (pop.to === 'group' && pop.groupId ? { kind: 'group' as const, id: pop.groupId } : { kind: 'region' as const, id: pop.regionId }))
const popTimeline = computed(() => byId(pj.doc.timelines, rt.openTimeline[rt.openTimeline.length - 1]) ?? pj.doc.timelines[0])
function assign(how: 'feed' | 'layer') {
  const source = pop.source!, target = popTarget.value
  pop.open = false
  const name = sourceName(pj.doc, source), where = findEntity(pj.doc, target)?.name ?? ''
  const preview = pj.mode === 'preview' ? 'Prepared in Preview – Take to Live to show it.' : undefined
  if (how === 'feed') {
    let replaced: string[] = []
    pj.commit(`Play ${name} on ${where}`, (d) => { replaced = setFeed(d, target, source).replaced })
    rt.toast({ kind: 'success', title: `${name} now plays on ${where}`, body: replaced.length ? `Replaced: ${replaced.join(', ')}` : preview, action: { label: 'Undo', run: () => pj.undo() } })
    return
  }
  const tl = popTimeline.value
  if (!tl) return
  const at = rt.playState(`timeline:${tl.id}`).time
  let res: ReturnType<typeof addToTargetLayer> | null = null
  pj.commit(`Add ${name} to ${tl.name}`, (d) => { res = addToTargetLayer(d, tl.id, target, source, at) })
  const r = res as ReturnType<typeof addToTargetLayer> | null
  if (!r) return
  rt.select({ kind: 'clip', id: r.clipId })
  rt.toast({
    kind: 'success', title: `${name} added to ${tl.name} at ${fmtTime(at)}`,
    body: [r.created ? `New layer “${where}” targets ${where}.` : '', r.replaced.length ? `Replaced: ${r.replaced.join(', ')}` : '', preview ?? ''].filter(Boolean).join(' ') || undefined,
    action: { label: 'Undo', run: () => pj.undo() },
  })
}

// ---------- engine lifecycle ----------
function frameSelection() {
  const refs = rt.selection.filter((s) => ['region', 'group', 'display', 'clip'].includes(s.kind))
  engine?.frameRefs(refs.length ? refs : null)
}
onMounted(() => {
  engine = new CanvasEngine(host.value!, () => doc.value)
  engine.onAfterRender = place
  engine.onViewChange = () => (zoomPct.value = engine?.zoom ?? null)
  engine.fitAllNow()
  if (ui.view === '3d') engine.setView('3d')
  if (rt.revealTick !== ui.revealSeen) { ui.revealSeen = rt.revealTick; setTimeout(frameSelection, 50) }
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('keyup', onKey, true)
  // ponytail: dev/e2e helper so tests can click objects in the WebGL canvas; one canvas pane at a time
  // mod+A in the canvas: every region and group (Regions mode) or every clip on screen (Media mode)
  registerSelectAll('canvas', () => ui.mode === 'regions'
    ? [...doc.value.groups.map((g): EntityRef => ({ kind: 'group', id: g.id })), ...doc.value.regions.map((r): EntityRef => ({ kind: 'region', id: r.id }))]
    : (engine?.onScreenClips() ?? []).map((id): EntityRef => ({ kind: 'clip', id })))
  ;(window as unknown as { __canvas?: unknown }).__canvas = {
    pick: (x: number, y: number) => engine?.pick(x, y)?.ref ?? null,
    /** what a click selects there in the current mode */
    target: (x: number, y: number) => under({ clientX: x, clientY: y })?.ref ?? null,
    hover: () => engine?.hover?.ref ?? null,
    blends: () => engine?.blendTexts ?? [],
    frameMs: () => engine?.frameMs ?? 0,
    project: (ref: EntityRef) => {
      const w = engine?.anchor(ref, 'c'), p = w && engine!.toScreen(w)
      if (!p) return null
      const r = host.value!.getBoundingClientRect()
      return { x: r.left + p.x, y: r.top + p.y }
    },
  }
})
onBeforeUnmount(() => {
  engine?.dispose()
  engine = null
  cancelAnimationFrame(hoverRaf)
  clearInterval(identTimer)
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('keyup', onKey, true)
  delete (window as unknown as { __canvas?: unknown }).__canvas
})

const rr = () => engine?.requestRender()
watch(() => [pj.doc, pj.liveDoc, rt.play, rt.selection], rr, { deep: true })
watch(() => [ui.mode, ui.tool, ui.live, labels.value, identify.value, space.value], rr)
watch(() => ui.view, (v) => engine?.setView(v))
// after the engine has synced the doc (a just-added region must be part of the frame)
watch(() => ui.frameTick, () => setTimeout(() => (ui.frameWhat === 'all' ? engine?.frameRefs(null) : frameSelection()), 50))
watch(() => rt.revealTick, (t) => {
  ui.revealSeen = t
  if (rt.primary && ['region', 'group', 'display', 'clip'].includes(rt.primary.kind)) setTimeout(frameSelection, 50)
})
// a clip picked elsewhere (timeline) is edited in Media mode on the region that shows it
watch(() => rt.primary, (p) => { if (p?.kind === 'clip' && engine && !engine.regionClips(engine.mediaRegion ?? '').includes(p.id)) engine.mediaRegion = null })

const modes = [{ value: 'media' as const, label: 'Media', testid: 'canvas-mode-media' }, { value: 'regions' as const, label: 'Regions', testid: 'canvas-mode-regions' }]
const views = [{ value: '2d' as const, label: '2D', testid: 'canvas-view-2d' }, { value: '3d' as const, label: '3D', testid: 'canvas-view-3d' }]
const tools = [{ id: 'translate', icon: Move, key: 'w', label: 'Move' }, { id: 'rotate', icon: RotateCw, key: 'e', label: 'Rotate' }, { id: 'scale', icon: Scaling, key: 'r', label: 'Scale' }] as const
</script>

<template>
  <div ref="root" data-testid="canvas-pane" tabindex="0" :class="['relative h-full w-full overflow-hidden bg-bg outline-none', space ? 'cursor-grab' : hoverMovable && 'cursor-move']"
    @pointerdown.capture="onPointerDownCapture" @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp" @pointerenter="setHover(true)" @pointerleave="setHover(false)"
    @dblclick="select($event, true)" @wheel="onWheel" @contextmenu.capture="onContextMenu"
    @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <EntityMenu :entity="menuEntity ?? { kind: 'region', id: '' }" :disabled="!menuEntity">
      <div ref="host" class="absolute inset-0" />
    </EntityMenu>

    <!-- labels & identify overlays, placed by the engine each frame -->
    <div class="pointer-events-none absolute inset-0 overflow-hidden">
      <div v-for="l in labels" :key="l.key" :ref="setEl(l.key)" :data-testid="`canvas-label-${l.id}`"
        :class="['absolute left-0 top-0 flex items-center gap-1 overflow-hidden whitespace-nowrap text-sm leading-none transition-opacity', l.member && 'rounded-xs bg-bg/70 px-1 py-0.5']"
        style="transform: translate(-9999px, 0)">
        <span class="min-w-0 truncate text-fg">{{ l.name }}</span><span v-if="l.kind" class="min-w-0 truncate text-fg-muted">{{ l.kind }}</span>
        <Pill v-if="l.live" tone="danger" dot class="shrink-0" data-testid="canvas-live-pill">LIVE</Pill>
        <Pill v-else-if="l.warn" tone="warning" class="shrink-0" :title="l.warn">{{ l.warn }}</Pill>
      </div>
      <div v-for="it in identify" :key="it.key" :ref="setEl(it.key)" data-testid="canvas-identify"
        class="absolute left-0 top-0 flex size-20 items-center justify-center rounded-md border-2 border-warning bg-bg/70 font-strong text-warning" style="font-size: 48px">{{ it.n }}</div>
      <div v-if="marquee" data-testid="canvas-marquee" class="absolute border border-accent bg-accent-subtle"
        :style="{ left: `${marquee.x}px`, top: `${marquee.y}px`, width: `${marquee.w}px`, height: `${marquee.h}px` }" />
    </div>

    <!-- toolbar (Figma: floating, top-left) -->
    <div class="absolute left-2 top-2 flex items-center gap-1.5" @pointerdown.stop @dblclick.stop>
      <div class="rounded-md border border-accent-border" title="What the gizmo edits (Tab)"><Segment v-model="ui.mode" :options="modes" /></div>
      <Segment v-model="ui.view" :options="views" :title="`Front 2D board / 3D room (${shortcutLabel('v')})`" />
      <div v-if="!ui.live || ui.mode === 'media'" class="flex items-center gap-0.5 rounded-sm bg-surface p-0.5">
        <IconButton v-for="t in tools" :key="t.id" :title="`${t.label} (${t.key.toUpperCase()})`" :active="ui.tool === t.id" :size="20" :data-testid="`canvas-tool-${t.id}`" @click="ui.tool = t.id">
          <component :is="t.icon" :size="12" />
        </IconButton>
      </div>
      <span class="h-4 w-px bg-muted" />
      <Button data-testid="canvas-add-region" :disabled="ui.live" title="Add a 1920×1080 region" @click="runCommand('canvas.addRegion')"><Plus :size="12" />Region</Button>
      <Button v-if="primaryGroup" data-testid="canvas-ungroup" :disabled="ui.live" :title="`Ungroup (${shortcutLabel('mod+shift+g')})`" @click="runCommand('canvas.ungroup', primaryGroup)"><Ungroup :size="12" />Ungroup</Button>
      <Button v-else data-testid="canvas-group" :disabled="ui.live || selRegions < 2" :title="`Group selected regions (${shortcutLabel('mod+g')})`" @click="runCommand('canvas.group')"><Group :size="12" />Group</Button>
      <IconButton title="Add display" bordered data-testid="canvas-add-display" :disabled="ui.live" @click="runCommand('canvas.addDisplay')"><Monitor :size="12" /></IconButton>
      <Button :active="ui.live" data-testid="canvas-live-output" title="Show what the outputs show right now (Live) instead of the prepared state" @click="ui.live = !ui.live"><Radio :size="12" />Live output</Button>
    </div>

    <!-- zoom / fit -->
    <div class="absolute bottom-2 right-2 flex items-center gap-1 rounded-sm bg-surface p-0.5" @pointerdown.stop>
      <span v-if="zoomPct !== null" class="px-1 text-sm text-fg-muted tabular" data-testid="canvas-zoom">{{ Math.round(zoomPct) }} %</span>
      <IconButton :title="`Frame all (${shortcutLabel('home')})`" :size="20" data-testid="canvas-fit" @click="engine?.frameRefs(null)"><Maximize :size="12" /></IconButton>
    </div>
    <div v-if="ui.mode === 'media' && rt.primary?.kind !== 'clip'" class="pointer-events-none absolute bottom-2 left-2 text-sm text-fg-muted">Click or drag content to transform it · Tab switches to Regions</div>

    <!-- UF0: preview / live indicators -->
    <template v-if="showPreview">
      <div class="pointer-events-none absolute inset-0 border-2 border-warning" />
      <div data-testid="canvas-preview-badge" class="pointer-events-none absolute right-2 top-2 rounded-sm bg-warning px-2 py-1 text-sm font-strong text-black">PREVIEW · changes are not live yet</div>
    </template>
    <div v-else-if="ui.live" data-testid="canvas-live-badge" class="pointer-events-none absolute right-2 top-2 flex items-center gap-1.5 rounded-sm bg-danger-subtle px-2 py-1 text-sm font-strong text-danger">
      <span class="size-2 rounded-full bg-danger" />LIVE OUTPUT · media edits go on air
    </div>

    <!-- drop choice -->
    <template v-if="pop.open">
      <div class="absolute inset-0" @pointerdown.stop="pop.open = false" />
      <div data-testid="canvas-drop-popover" class="absolute z-20 w-[264px] rounded-md border border-muted bg-surface p-1 text-md shadow-2xl" :style="{ left: `${pop.x}px`, top: `${pop.y}px` }" @pointerdown.stop>
        <div class="truncate px-2 pt-1 pb-1.5 text-sm text-fg-muted">Assign <span class="text-fg">{{ sourceName(pj.doc, pop.source) }}</span></div>
        <div v-if="pop.groupId" class="px-1 pb-1">
          <Segment v-model="pop.to" stretch :options="[{ value: 'group', label: `${byId(pj.doc.groups, pop.groupId)?.name ?? 'Group'} (group)` }, { value: 'region', label: byId(pj.doc.regions, pop.regionId)?.name ?? 'Region' }]" />
        </div>
        <button data-testid="canvas-drop-feed" class="flex w-full flex-col items-start gap-0.5 rounded-xs px-2 py-1.5 text-left hover:bg-accent" @click="assign('feed')">
          <span>Play directly on {{ pop.to === 'group' ? 'group' : 'region' }}</span><span class="text-sm opacity-70">Replaces what plays there now</span>
        </button>
        <button data-testid="canvas-drop-layer" :disabled="!popTimeline" class="flex w-full flex-col items-start gap-0.5 rounded-xs px-2 py-1.5 text-left hover:bg-accent disabled:opacity-40" @click="assign('layer')">
          <span>Add to timeline layer targeting this {{ pop.to === 'group' ? 'group' : 'region' }}</span>
          <span class="text-sm opacity-70">{{ popTimeline?.name }} · at {{ fmtTime(rt.play[`timeline:${popTimeline?.id}`]?.time ?? 0) }}</span>
        </button>
      </div>
    </template>
  </div>
</template>
