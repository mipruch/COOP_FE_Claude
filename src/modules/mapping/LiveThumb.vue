<script setup lang="ts">
// Small live preview of what regions show: samples the pooled <video> of each region's top leaf
// into a <canvas> at ~4 fps. `layers` places each region inside the frame (output crop / group slice).
// ponytail: one shared 'thumb' decoder per file; two regions showing one file at different times will seek-fight.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Id, Rect } from '@/core/model'
import { byId, groupSlice, regionFeeds, regionStack } from '@/core/resolve'
import { assetUrl } from '@/core/media'
import { acquire, isReady, sync } from '@/core/videoPool'
import { useClockFn } from '@/core/clock'
import { useProject } from '@/core/store/project'

const p = withDefaults(defineProps<{ layers: { regionId: Id; rect?: Rect }[]; w?: number; h?: number; offline?: boolean; label?: boolean }>(), { w: 136, h: 76, label: true })
const pj = useProject()
const clock = useClockFn()
const canvas = ref<HTMLCanvasElement>()
const empty = ref(true)

function draw() {
  const c = canvas.value
  const g = c?.getContext('2d')
  if (!c || !g) return
  g.clearRect(0, 0, c.width, c.height)
  if (p.offline) return
  const doc = pj.liveDoc
  const feeds = regionFeeds(doc)
  let any = false
  for (const l of p.layers) {
    const leaves = regionStack(doc, l.regionId, clock, feeds).filter((x) => !x.missing)
    const r = l.rect ?? { x: 0, y: 0, w: 1, h: 1 }
    const slice = (feeds[l.regionId] ?? []).some((f) => f.groupId) ? groupSlice(doc, l.regionId) : null
    for (const leaf of leaves) {
      const url = assetUrl(byId(doc.assets, leaf.assetId), leaf.version)
      if (!url) continue
      const el = acquire(url, 'thumb')
      sync(el, leaf.time, true)
      if (!isReady(el)) continue
      const sw = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth
      const sh = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight
      if (!sw || !sh) continue
      g.globalAlpha = leaf.opacity
      g.drawImage(el, slice ? sw * slice.u0 : 0, 0, slice ? sw * (slice.u1 - slice.u0) : sw, sh, r.x * c.width, r.y * c.height, r.w * c.width, r.h * c.height)
      any = true
    }
  }
  g.globalAlpha = 1
  empty.value = !any
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { draw(); timer = setInterval(draw, 250) })
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="relative shrink-0 overflow-hidden rounded-xs bg-bg" :style="{ width: w + 'px', height: h + 'px' }">
    <canvas ref="canvas" :width="w * 2" :height="h * 2" class="size-full" />
    <div v-if="offline" class="absolute inset-0 flex items-center justify-center bg-danger-subtle text-sm font-strong text-danger">Offline</div>
    <div v-else-if="empty && label && h >= 30" class="absolute inset-0 flex items-center justify-center text-sm text-fg-muted">No content</div>
    <slot />
  </div>
</template>
