<script lang="ts">
// last good frame of each pooled decoder slot, shared by every thumbnail (a decoder that is seeking or loading keeps
// showing it). ponytail: one small snapshot per slot key, never evicted; fine for a show's few dozen clips.
const frames = new Map<string, HTMLCanvasElement>()
const SNAP_W = 960
</script>

<script setup lang="ts">
// Small live preview of what regions show, drawn like the Canvas: each region's whole stack bottom → top with its
// scaling mode, clip transform, opacity and blend, cut to the region's 2D slice of its content frame (the group's
// when it spans one). `layers` places each region inside the thumbnail (output crop / group member rect).
// Samples the pooled <video>s at ~4 fps through the Canvas' own slots (one per region / group and leaf), so every
// view of a region shares one decoder at one time: no seek fights. Leaves are drawn from their last good frame, so a
// seeking / loading decoder never blanks the thumbnail, and a paused feed shows a still frame.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { BlendMode, Id, Rect } from '@/core/model'
import { byId, currentVersion, groupFrame, groupSlice, regionFeeds, regionStack, type RegionFeed } from '@/core/resolve'
import { versionUrl } from '@/core/media'
import { acquire, isReady, sync } from '@/core/videoPool'
import { useClockFn } from '@/core/clock'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { leafRect } from './graph'

const p = withDefaults(defineProps<{ layers: { regionId: Id; rect?: Rect }[]; w?: number; h?: number; offline?: boolean; label?: boolean }>(), { w: 136, h: 76, label: true })
const pj = useProject()
const rt = useRuntime()
const clock = useClockFn()
const canvas = ref<HTMLCanvasElement>()
const empty = ref(true)

const BLEND: Record<BlendMode, GlobalCompositeOperation> = { normal: 'source-over', add: 'lighter', screen: 'screen', multiply: 'multiply' }
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
/** transport a feed runs on (same keys as the Canvas engine) */
const transport = (f: RegionFeed, rid: Id) => (f.via === 'layer' ? `timeline:${f.timelineId}` : f.source.kind === 'asset' ? `region:${f.groupId ?? rid}` : `${f.source.kind}:${f.source.id}`)

let stale = 0
function draw() {
  const c = canvas.value
  const g = c?.getContext('2d')
  if (!c || !g) return
  if (p.offline) { g.clearRect(0, 0, c.width, c.height); return }
  const doc = pj.liveDoc
  const feeds = regionFeeds(doc)
  const ops: (() => void)[] = []
  let pending = false
  for (const l of p.layers) {
    const r = byId(doc.regions, l.regionId)
    if (!r) continue
    const d = l.rect ?? FULL
    for (const f of feeds[r.id] ?? []) {
      // content frame (px) and the region's slice of it, y down
      const s = f.groupId ? groupSlice(doc, r.id) : null
      const gf = s ? groupFrame(doc, s.groupId) : null
      const fw = gf?.width ?? r.width, fh = gf?.height ?? r.height
      const sl = s ? { x: s.u0 * fw, y: (1 - s.v1) * fh, w: (s.u1 - s.u0) * fw, h: (s.v1 - s.v0) * fh } : { x: 0, y: 0, w: fw, h: fh }
      const scaling = (f.groupId ? byId(doc.groups, f.groupId)?.scaling : undefined) ?? r.scaling
      const playing = !!rt.play[transport(f, r.id)]?.playing
      for (const leaf of regionStack(doc, r.id, clock, { [r.id]: [f] })) {
        const a = byId(doc.assets, leaf.assetId)
        const v = a && currentVersion(a, leaf.version)
        const url = versionUrl(v)
        if (leaf.missing || !a || a.kind === 'audio' || !v || !url) continue
        const key = `cv:${f.groupId ?? r.id}:${leaf.path.join('>') || leaf.assetId}`
        const el = acquire(url, key, a.kind === 'image' ? 'image' : undefined)
        const seeking = el instanceof HTMLVideoElement && el.seeking
        if (!seeking) sync(el, leaf.time, playing) // never interrupt a seek in progress: it would never finish
        let img = frames.get(key)
        const nw = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth
        const nh = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight
        if (isReady(el) && !seeking && nw && nh) {
          if (!img) frames.set(key, (img = document.createElement('canvas')))
          const k = Math.min(1, SNAP_W / nw)
          if (img.width !== Math.round(nw * k)) { img.width = Math.round(nw * k); img.height = Math.round(nh * k) }
          img.getContext('2d')!.drawImage(el, 0, 0, img.width, img.height)
        }
        if (!img) { pending = true; continue }
        const src = img
        const q = leafRect(scaling, fw, fh, v.width || img.width, v.height || img.height, leaf.transform)
        ops.push(() => {
          g.save()
          g.beginPath()
          g.rect(d.x * c.width, d.y * c.height, d.w * c.width, d.h * c.height)
          g.clip()
          g.translate(d.x * c.width, d.y * c.height)
          g.scale((d.w * c.width) / sl.w, (d.h * c.height) / sl.h)
          g.translate(q.cx - sl.x, q.cy - sl.y)
          g.rotate(q.rot)
          g.globalAlpha = leaf.opacity
          g.globalCompositeOperation = BLEND[leaf.blend]
          g.drawImage(src, -q.w / 2, -q.h / 2, q.w, q.h)
          g.restore()
        })
      }
    }
  }
  // a leaf never seen yet: keep the previous picture for ~1 s rather than draw an incomplete stack
  if (pending && ++stale < 4) { empty.value = false; return }
  stale = 0
  g.clearRect(0, 0, c.width, c.height)
  if (ops.length) { g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height) } // outputs show black where nothing is mapped
  for (const op of ops) op()
  empty.value = !ops.length && !pending
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { draw(); timer = setInterval(draw, 250) })
onBeforeUnmount(() => clearInterval(timer))
watch(() => [p.w, p.h], draw, { flush: 'post' }) // resizing the <canvas> clears it: redraw at once
</script>

<template>
  <div class="relative shrink-0 overflow-hidden rounded-xs bg-bg" :style="{ width: w + 'px', height: h + 'px' }">
    <canvas ref="canvas" :width="w * 2" :height="h * 2" class="size-full" data-testid="live-thumb" />
    <div v-if="offline" class="absolute inset-0 flex items-center justify-center bg-danger-subtle text-sm font-strong text-danger">Offline</div>
    <div v-else-if="empty && label && h >= 30" class="absolute inset-0 flex items-center justify-center text-sm text-fg-muted">No content</div>
    <slot />
  </div>
</template>
