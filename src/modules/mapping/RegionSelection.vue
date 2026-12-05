<script setup lang="ts">
// Region Selection (Figma 78:1367): which part of an output frame shows a region (Mapping.crop).
// Drag the rectangle / its 8 handles (snaps to edges, ½, ⅓; Shift keeps aspect) or type px values. The region may hang
// outside the output: that part is dimmed. The box shows the region's own frame squeezed into it, as the output would.
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { Crop, Maximize, Scaling } from 'lucide-vue-next'
import type { Id, Mapping, Rect } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import Button from '@/ui/Button.vue'
import NumberField from '@/ui/NumberField.vue'
import EmptyState from '@/ui/EmptyState.vue'
import LiveThumb from './LiveThumb.vue'
import { dragCrop, MIN_CROP, mismatchOf, outsideOf, type CropHandle } from './graph'

const pj = useProject()
const rt = useRuntime()

/** the output in focus: from the selection, else the last selected mapping / output / region */
const focus = computed<{ outputId: Id; mappingId?: Id } | null>(() => {
  for (const r of [rt.primary, rt.lastByKind.mapping, rt.lastByKind.output, rt.lastByKind.region]) {
    if (!r) continue
    if (r.kind === 'mapping') { const m = byId(pj.doc.mappings, r.id); if (m) return { outputId: m.outputId, mappingId: m.id } }
    if (r.kind === 'output' && pj.doc.pcs.some((p) => p.outputs.some((o) => o.id === r.id))) return { outputId: r.id }
    if (r.kind === 'region') { const m = pj.doc.mappings.find((x) => x.regionId === r.id); if (m) return { outputId: m.outputId, mappingId: m.id } }
  }
  return null
})
const pc = computed(() => pj.doc.pcs.find((p) => p.outputs.some((o) => o.id === focus.value?.outputId)))
const out = computed(() => pc.value?.outputs.find((o) => o.id === focus.value?.outputId))
const tabs = computed(() => pj.doc.mappings.filter((m) => m.outputId === focus.value?.outputId))
const picked = ref<Id | null>(null)
const active = computed<Mapping | undefined>(() => tabs.value.find((m) => m.id === picked.value) ?? tabs.value.find((m) => m.id === focus.value?.mappingId) ?? tabs.value[0])
const region = computed(() => byId(pj.doc.regions, active.value?.regionId))
const regionName = (m: Mapping) => byId(pj.doc.regions, m.regionId)?.name ?? '?'
const mismatch = computed(() => (active.value ? mismatchOf(pj.doc, active.value) : undefined))
const outside = computed(() => (active.value ? outsideOf(pj.doc, active.value) : undefined))
const offline = computed(() => !!pc.value && ['offline', 'booting'].includes(rt.pcStatus(pc.value.id)))

// fit the output frame into the panel
const box = ref<HTMLElement>()
const { width: bw, height: bh } = useElementSize(box)
const frame = computed(() => {
  const o = out.value
  if (!o) return { w: 0, h: 0 }
  const s = Math.min((bw.value - 48) / o.width, (bh.value - 56) / o.height)
  return { w: Math.max(0, Math.round(o.width * s)), h: Math.max(0, Math.round(o.height * s)) }
})

function setCrop(crop: Rect, label = 'Adjust crop', coalesce = true) {
  const id = active.value?.id
  if (!id) return
  pj.commit(`${label} of ${region.value?.name}`, (d) => { const m = byId(d.mappings, id); if (m) m.crop = crop }, coalesce ? { coalesce: `crop:${id}` } : {})
}
function startDrag(e: PointerEvent, h: CropHandle) {
  const m = active.value
  if (!m) return
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  const x0 = e.clientX, y0 = e.clientY, r0 = { ...m.crop }
  const move = (ev: PointerEvent) => setCrop(dragCrop(r0, h, (ev.clientX - x0) / frame.value.w, (ev.clientY - y0) / frame.value.h, ev.shiftKey))
  const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up) }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
}
const px = computed(() => {
  const c = active.value?.crop, o = out.value
  return c && o ? { x: Math.round(c.x * o.width), y: Math.round(c.y * o.height), w: Math.round(c.w * o.width), h: Math.round(c.h * o.height) } : null
})
function setPx(k: 'x' | 'y' | 'w' | 'h', v: number) {
  const c = active.value?.crop, o = out.value
  if (!c || !o) return
  const n = { ...c, [k]: v / (k === 'x' || k === 'w' ? o.width : o.height) }
  n.w = Math.max(MIN_CROP, n.w); n.h = Math.max(MIN_CROP, n.h)
  setCrop(n, 'Set crop', false)
}
function matchRegion() {
  const o = out.value, r = region.value, c = active.value?.crop
  if (!o || !r || !c) return
  setCrop({ x: c.x, y: c.y, w: r.width / o.width, h: r.height / o.height }, 'Match region size', false)
}
const HANDLES: { h: CropHandle; cls: string }[] = [
  { h: 'nw', cls: '-left-1 -top-1 cursor-nwse-resize' }, { h: 'n', cls: 'left-1/2 -top-1 -translate-x-1/2 cursor-ns-resize' }, { h: 'ne', cls: '-right-1 -top-1 cursor-nesw-resize' },
  { h: 'e', cls: '-right-1 top-1/2 -translate-y-1/2 cursor-ew-resize' }, { h: 'se', cls: '-right-1 -bottom-1 cursor-nwse-resize' }, { h: 's', cls: 'left-1/2 -bottom-1 -translate-x-1/2 cursor-ns-resize' },
  { h: 'sw', cls: '-left-1 -bottom-1 cursor-nesw-resize' }, { h: 'w', cls: '-left-1 top-1/2 -translate-y-1/2 cursor-ew-resize' },
]
const pct = (v: number) => `${v * 100}%`
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-bg text-fg" data-testid="region-selection-pane">
    <EmptyState v-if="!out || !pc" title="No output selected" hint="Click a connection or an output in Mapping to choose which part of the output frame shows the region.">
      <template #icon><Crop :size="20" class="text-fg-muted" /></template>
    </EmptyState>
    <template v-else>
      <div class="flex shrink-0 flex-wrap items-center gap-1.5 px-2 pt-1 pb-2">
        <span class="text-sm text-fg-muted">Regions on {{ pc.name }} {{ out.name }}:</span>
        <button v-for="m in tabs" :key="m.id" type="button" :data-testid="`crop-tab-${m.id}`"
          :class="['h-5 rounded-sm border px-2 text-sm', m.id === active?.id ? 'border-accent-border bg-accent-subtle text-accent font-strong' : 'border-muted text-fg-muted hover:text-fg']"
          @click="picked = m.id">{{ regionName(m) }}</button>
        <span v-if="!tabs.length" class="text-sm text-fg-muted">none – connect a region in Mapping</span>
        <span class="flex-1" />
        <template v-if="active && px">
          <div class="flex w-80 gap-1">
            <NumberField :model-value="px.x" label="X" unit="px" :precision="0" @commit="(v) => setPx('x', v)" />
            <NumberField :model-value="px.y" label="Y" unit="px" :precision="0" @commit="(v) => setPx('y', v)" />
            <NumberField :model-value="px.w" label="W" unit="px" :precision="0" @commit="(v) => setPx('w', v)" />
            <NumberField :model-value="px.h" label="H" unit="px" :precision="0" @commit="(v) => setPx('h', v)" />
          </div>
          <span v-if="outside" class="rounded-sm bg-warning-subtle px-1.5 text-sm text-warning" data-testid="crop-outside">{{ outside }}</span>
          <Button v-if="mismatch" variant="warning" :title="mismatch" data-testid="crop-match" @click="matchRegion"><Scaling :size="12" />Match region size</Button>
          <Button data-testid="crop-reset" @click="setCrop({ x: 0, y: 0, w: 1, h: 1 }, 'Reset crop', false)"><Maximize :size="12" />Reset to full</Button>
        </template>
      </div>
      <div ref="box" class="relative min-h-0 flex-1 overflow-hidden">
        <div class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" :style="{ width: frame.w + 'px', height: frame.h + 'px' }">
          <div class="absolute -top-5 left-0 z-10 text-sm text-fg tabular">{{ pc.name }} {{ out.name }} {{ out.width }}×{{ out.height }}<span v-if="offline" class="ml-2 text-danger">· PC offline</span></div>
          <div class="absolute inset-0 rounded-xs border border-muted bg-surface/40 bg-[linear-gradient(var(--color-grid)_1px,transparent_1px),linear-gradient(90deg,var(--color-grid)_1px,transparent_1px)] bg-[size:33.333%_33.333%]" />
          <div v-for="m in tabs.filter((x) => x.id !== active?.id)" :key="m.id" class="absolute border border-dashed border-fg-muted/60 text-sm text-fg-muted"
            :style="{ left: pct(m.crop.x), top: pct(m.crop.y), width: pct(m.crop.w), height: pct(m.crop.h) }"><span class="m-1 inline-block">{{ regionName(m) }}</span></div>
          <div v-if="active" class="absolute cursor-move border border-accent" data-testid="crop-rect"
            :style="{ left: pct(active.crop.x), top: pct(active.crop.y), width: pct(active.crop.w), height: pct(active.crop.h) }" @pointerdown.prevent="startDrag($event, 'move')">
            <LiveThumb :layers="[{ regionId: active.regionId }]" :w="Math.max(1, Math.round(frame.w * active.crop.w))" :h="Math.max(1, Math.round(frame.h * active.crop.h))" :label="false" class="!rounded-none opacity-80" />
            <!-- dims everything outside the output frame (the part of the region that is not shown) -->
            <div v-if="outside" class="pointer-events-none absolute shadow-[0_0_0_9999px_rgb(0_0_0/0.6)]" data-testid="crop-port-mask"
              :style="{ left: pct(-active.crop.x / active.crop.w), top: pct(-active.crop.y / active.crop.h), width: pct(1 / active.crop.w), height: pct(1 / active.crop.h) }" />
            <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center text-sm text-fg [text-shadow:0_1px_2px_rgb(0_0_0/0.8)]">
              <span class="font-strong">{{ region?.name }}</span><span class="tabular">{{ region?.width }}×{{ region?.height }}</span>
              <span v-if="mismatch" class="mt-1 rounded-sm bg-warning-subtle px-1 text-warning">area {{ px?.w }}×{{ px?.h }} – scaled</span>
            </div>
            <span v-for="hd in HANDLES" :key="hd.h" :data-testid="`crop-handle-${hd.h}`" :class="['absolute size-2 bg-accent', hd.cls]" @pointerdown.stop.prevent="startDrag($event, hd.h)" />
          </div>
          <div class="pointer-events-none absolute inset-0 rounded-xs border border-fg-muted" data-testid="crop-port-frame" />
        </div>
      </div>
      <div class="shrink-0 px-2 pb-1 text-sm text-fg-muted">Drag the frame or its handles · edges snap to ½ and ⅓ · Shift keeps the aspect ratio</div>
    </template>
  </div>
</template>
