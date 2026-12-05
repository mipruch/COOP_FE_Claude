<script setup lang="ts">
// Details › Clip (Figma 78:1359): source, timing, playback mode, transform, compositing, audio.
import { computed } from 'vue'
import { ArrowLeftRight, ArrowRight, ArrowRightToLine, FolderSearch, Repeat, RotateCcw } from 'lucide-vue-next'
import type { BlendMode, Clip, PlaybackMode, Vec3 } from '@/core/model'
import { identity } from '@/core/model'
import { byId, clipEnd, clipLength, fmtTC, sourceDuration } from '@/core/resolve'
import { sourceName } from '@/core/entities'
import { assetUrl } from '@/core/media'
import { thumbFor } from '@/core/thumbs'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import TypeTag from '@/ui/TypeTag.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import NumberField from '@/ui/NumberField.vue'
import TimecodeField from '@/ui/TimecodeField.vue'
import Segment from '@/ui/Segment.vue'
import SliderField from '@/ui/SliderField.vue'
import Select from '@/ui/Select.vue'
import Button from '@/ui/Button.vue'
import Thumb from '@/ui/Thumb.vue'
import EmptyState from '@/ui/EmptyState.vue'
import LiveThumb from '@/modules/mapping/LiveThumb.vue'
import { fpsOf, resolveOverlap } from './ops'
import { isMissing, maxOut, timelineOfClip } from './state'

const p = defineProps<{ entityId?: string }>()
const pj = useProject()
const tl = computed(() => (p.entityId ? timelineOfClip(pj.doc, p.entityId) : undefined))
const clip = computed(() => byId(tl.value?.clips ?? [], p.entityId))
const layerNo = computed(() => (tl.value && clip.value ? tl.value.layers.findIndex((l) => l.id === clip.value!.layerId) + 1 : 0))
const asset = computed(() => (clip.value?.source.kind === 'asset' ? byId(pj.doc.assets, clip.value.source.id) : undefined))
const missing = computed(() => !!clip.value && isMissing(pj.doc, clip.value.source))
const thumb = computed(() => (asset.value && asset.value.kind !== 'audio' ? thumbFor(assetUrl(asset.value)) : undefined))
const srcDur = computed(() => (clip.value ? sourceDuration(pj.doc, clip.value.source) : 0))
/** the region whose live output this clip shows (a virtual display used as media) */
const region = computed(() => (clip.value?.source.kind === 'region' ? byId(pj.doc.regions, clip.value.source.id) : undefined))
const fps = computed(() => fpsOf(tl.value))
const limit = computed(() => (clip.value ? maxOut(pj.doc, clip.value) : Infinity))

/** edit this clip; `coalesce` merges a scrub into one undo step; `overlap` trims neighbours afterwards */
function set(label: string, fn: (c: Clip) => void, field?: string, overlap = false) {
  const tid = tl.value?.id, id = p.entityId
  if (!tid || !id) return
  pj.commit(`${label} – ${clip.value?.name}`, (d) => {
    const t = byId(d.timelines, tid), c = byId(t?.clips ?? [], id)
    if (!t || !c) return
    fn(c)
    if (overlap) resolveOverlap(t, id)
  }, field ? { coalesce: `clip-${id}-${field}` } : {})
}
const num = (label: string, field: string, fn: (c: Clip, v: number) => void) => ({
  'onUpdate:modelValue': (v: number) => set(label, (c) => fn(c, v), field),
  onCommit: () => set(label, () => {}, field, true),
})
const fields = {
  in: num('Set in-point', 'in', (c, v) => { c.in = Math.max(0, Math.min(v, c.out - c.speed / fps.value)) }),
  out: num('Set out-point', 'out', (c, v) => { c.out = Math.max(c.in + c.speed / fps.value, Math.min(v, limit.value)) }),
  start: num('Move', 'start', (c, v) => { c.start = Math.max(0, v) }),
  dur: num('Set duration', 'dur', (c, v) => { c.out = Math.max(c.in + c.speed / fps.value, Math.min(c.in + v * c.speed, limit.value)) }),
  speed: num('Set speed', 'speed', (c, v) => { c.speed = Math.max(0.05, v) }),
}
function vec(key: 'pos' | 'rot' | 'scale', axis: keyof Vec3, v: number) {
  set(`Transform ${key}`, (c) => { c.transform[key][axis] = key === 'scale' ? v / 100 : v }, `tf-${key}-${axis}`)
}
const mode = computed({ get: () => clip.value?.mode ?? 'once', set: (m: PlaybackMode) => set(`Playback ${m}`, (c) => { c.mode = m; if (m === 'once') c.out = Math.min(c.out, maxOut(pj.doc, c)) }) })
const blend = computed({ get: () => clip.value?.blend ?? 'normal', set: (v: string) => set('Blend mode', (c) => { c.blend = v as BlendMode }) })
/** timing bar: file length vs used range */
const bar = computed(() => {
  const c = clip.value
  if (!c) return null
  const total = Math.max(Number.isFinite(srcDur.value) ? srcDur.value : 0, c.out, 0.001)
  return { file: Math.min(1, srcDur.value / total), a: c.in / total, b: c.out / total }
})
const thumbKind = computed(() => (missing.value ? 'missing' : clip.value?.source.kind === 'asset' ? asset.value?.kind ?? 'video' : clip.value?.source.kind))
</script>

<template>
  <div v-if="clip && tl" class="flex flex-col gap-1.5 px-2 pb-4 pt-2" data-testid="details-clip">
    <div><TypeTag kind="clip" /></div>
    <div class="text-lg font-strong truncate">{{ clip.name }}</div>
    <div class="text-sm text-fg-muted tabular">Layer {{ layerNo }} · {{ fmtTC(clip.start, fps) }} → {{ fmtTC(clipEnd(clip), fps) }}</div>
    <div class="mt-1 aspect-video w-full overflow-hidden rounded-sm bg-surface">
      <LiveThumb v-if="region" :layers="[{ regionId: region.id }]" :w="232" :h="Math.round((232 * region.height) / region.width) || 130" class="mx-auto" />
      <img v-else-if="thumb" :src="thumb" class="size-full object-cover" alt="" draggable="false" />
      <div v-else class="flex size-full items-center justify-center"><Thumb :kind="thumbKind" :w="64" :h="36" /></div>
    </div>

    <SectionTitle title="General" />
    <span class="text-sm text-fg-muted">Name</span>
    <TextField :model-value="clip.name" @commit="(v) => set('Rename', (c) => { c.name = v.trim() || c.name })" />
    <PropertyRow label="Source">
      <div class="flex items-center gap-2">
        <span :class="['truncate', missing && 'text-danger']">{{ missing ? 'Missing source (deleted)' : sourceName(pj.doc, clip.source) }}{{ asset ? ` · v${asset.currentVersion}` : region ? ` · ${region.width}×${region.height} live output` : '' }}</span>
        <Button v-if="!missing" variant="ghost" title="Show the source in its browser" @click="runCommand('timeline.revealSource', { kind: 'clip', id: clip.id })"><FolderSearch :size="12" />Reveal</Button>
      </div>
    </PropertyRow>

    <SectionTitle title="Timing" />
    <p v-if="region" class="text-sm text-fg-muted" data-testid="clip-live-note">Shows what {{ region.name }} shows right now, on its own playback. The clip sets when and where it appears; Transform places the whole {{ region.width }}×{{ region.height }} frame.</p>
    <div v-else-if="bar" class="relative h-2 rounded-full bg-muted/50" title="Grey: source file · Blue: the part this clip plays">
      <div class="absolute inset-y-0 left-0 rounded-full bg-muted" :style="{ width: bar.file * 100 + '%' }" />
      <div class="absolute inset-y-0 bg-accent" :style="{ left: bar.a * 100 + '%', width: (bar.b - bar.a) * 100 + '%' }" />
    </div>
    <div v-if="!region" class="flex gap-3 text-sm text-fg-muted">
      <span class="flex items-center gap-1"><span class="size-2 rounded-xs bg-muted" />File {{ srcDur ? fmtTC(srcDur, fps) : '—' }}</span>
      <span class="flex items-center gap-1"><span class="size-2 rounded-xs bg-accent" />Clip {{ fmtTC(clipLength(clip), fps) }}</span>
    </div>
    <div class="flex gap-1.5"><TimecodeField label="In" testid="clip-in" :fps="fps" :model-value="clip.in" v-bind="fields.in" /><TimecodeField label="Out" testid="clip-out" :fps="fps" :model-value="clip.out" v-bind="fields.out" /></div>
    <div class="flex gap-1.5"><TimecodeField label="Start" testid="clip-start" :fps="fps" :model-value="clip.start" v-bind="fields.start" /><TimecodeField label="Duration" testid="clip-duration" :fps="fps" :model-value="clipLength(clip)" v-bind="fields.dur" /></div>
    <template v-if="!region"><!-- a live output plays on its own transport: speed and loop do not apply -->
    <div class="flex gap-1.5"><NumberField label="Speed" unit="×" :step="0.01" :min="0.05" :model-value="clip.speed" v-bind="fields.speed" /><div class="flex-1" /></div>
    <span class="text-sm text-fg-muted">Playback Mode</span>
    <Segment v-model="mode" stretch :options="[{ value: 'once', label: 'Once & Hold', icon: ArrowRightToLine, testid: 'clip-mode-once' }, { value: 'pingpong', label: 'Ping-Pong', icon: ArrowLeftRight, testid: 'clip-mode-pingpong' }, { value: 'loop', label: 'Loop', icon: Repeat, testid: 'clip-mode-loop' }]" />
    </template>

    <SectionTitle title="Transform" />
    <template v-for="row in ([['pos', 'Position', 'px', 1], ['rot', 'Rotation', '°', 1], ['scale', 'Scale', '%', 100]] as const)" :key="row[0]">
      <span class="text-sm text-fg-muted">{{ row[1] }}</span>
      <div class="flex gap-1.5">
        <NumberField v-for="ax in (['x', 'y', 'z'] as const)" :key="ax" :label="ax.toUpperCase()" :unit="row[2]" :precision="row[0] === 'scale' ? 0 : 2"
          :model-value="clip.transform[row[0]][ax] * row[3]" @update:model-value="(v) => vec(row[0], ax, v)" />
      </div>
    </template>

    <SectionTitle title="Compositing" />
    <SliderField label="Opacity" :model-value="clip.opacity" @update:model-value="(v) => set('Opacity', (c) => { c.opacity = v }, 'opacity')" />
    <div class="flex items-center gap-2"><span class="w-20 shrink-0 text-sm text-fg-muted">Blend Mode</span>
      <Select v-model="blend" :options="[{ value: 'normal', label: 'Normal' }, { value: 'add', label: 'Add' }, { value: 'screen', label: 'Screen' }, { value: 'multiply', label: 'Multiply' }]" />
    </div>
    <SectionTitle title="Audio" />
    <SliderField label="Volume" :model-value="clip.volume" @update:model-value="(v) => set('Volume', (c) => { c.volume = v }, 'volume')" />
    <div class="mt-2 flex gap-1.5">
      <Button @click="set('Reset transform', (c) => { c.transform = identity() })"><RotateCcw :size="12" />Reset Transform</Button>
      <Button v-if="!missing" @click="runCommand('timeline.revealSource', { kind: 'clip', id: clip.id })"><ArrowRight :size="12" />Show {{ ({ asset: 'Asset', playlist: 'Playlist', timeline: 'Timeline', region: 'Region' })[clip.source.kind] }}</Button>
    </div>
  </div>
  <EmptyState v-else title="Clip not found" hint="It may have been deleted." />
</template>
