<script setup lang="ts">
// One clip box (Figma 78:1361 "Clip Body"). Pure view: pointer handling lives in TimelinePane
// (event delegation via data-clip / data-edge), so a drag never re-renders the clips.
import { computed } from 'vue'
import { AudioLines, Film, Image, ImageOff, ListVideo, Clapperboard, Repeat, ArrowLeftRight, MonitorPlay } from 'lucide-vue-next'
import type { Clip } from '@/core/model'
import { SOURCE_COLORS } from '@/core/model'
import { clipLength } from '@/core/resolve'
import { waveform } from '@/core/media'
import { thumbFor } from '@/core/thumbs'
import EntityMenu from '@/ui/EntityMenu.vue'
import { PAD } from './state'

export type ClipLook = 'video' | 'audio' | 'image' | 'playlist' | 'timeline' | 'region' | 'missing'
const p = defineProps<{ clip: Clip; pps: number; top: number; look: ClipLook; selected: boolean; locked: boolean; hidden: boolean; url?: string; srcDur: number }>()

const width = computed(() => Math.max(4, clipLength(p.clip) * p.pps))
const icon = computed(() => ({ video: Film, audio: AudioLines, image: Image, playlist: ListVideo, timeline: Clapperboard, region: MonitorPlay, missing: ImageOff })[p.look])
const bg = computed(() => (p.look === 'missing' ? 'var(--color-danger)' : SOURCE_COLORS[p.look === 'playlist' || p.look === 'timeline' || p.look === 'region' ? p.look : 'asset']))
const thumb = computed(() => (p.look === 'video' || p.look === 'image' ? thumbFor(p.url) : undefined))
const wave = computed(() => {
  if (p.look !== 'audio') return ''
  const n = Math.max(8, Math.min(240, Math.round(width.value / 3)))
  return waveform(p.clip.source.id, n).map((h, i) => `M${i + 0.5} ${0.5 - h / 2}V${0.5 + h / 2}`).join('')
})
/** source-loop boundaries (loop / ping-pong repeats), px from the clip's left edge */
const repeats = computed(() => {
  const c = p.clip
  if (c.mode === 'once' || p.srcDur <= 0 || p.look === 'region') return [] // a live output does not repeat
  const out: number[] = []
  for (let k = Math.floor(c.in / p.srcDur) + 1; k * p.srcDur < c.out && out.length < 200; k++) out.push(((k * p.srcDur - c.in) / c.speed) * p.pps)
  return out
})
const title = computed(() => (p.look === 'missing' ? `${p.clip.name} — source missing (deleted from the library)`
  : p.look === 'region' ? `${p.clip.name} — live output of the region (what it shows right now); double-click to show the region`
  : p.look === 'playlist' || p.look === 'timeline' ? `${p.clip.name} — double-click to open` : p.clip.name))
</script>

<template>
  <EntityMenu :entity="{ kind: 'clip', id: clip.id }">
    <div :data-testid="`clip-${clip.id}`" :data-clip="clip.id" :title="title" :data-selected="selected || undefined" :data-look="look"
      :class="['tl-clip group absolute flex h-12 items-center overflow-hidden rounded-sm border border-white/10',
        look === 'timeline' || look === 'region' ? 'text-black' : 'text-fg',
        selected ? 'outline-[1.5px] outline-white outline-offset-0 z-[2]' : 'hover:border-white/30',
        locked ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing', hidden && 'opacity-40']"
      :style="{ left: PAD + clip.start * pps + 'px', top: top + 8 + 'px', width: width + 'px', background: bg }">
      <div v-if="thumb" class="pointer-events-none absolute inset-0 opacity-[0.18] bg-repeat-x" :style="{ backgroundImage: `url(${thumb})`, backgroundSize: 'auto 100%' }" />
      <svg v-if="wave" class="pointer-events-none absolute inset-x-0 top-1 bottom-1 h-[calc(100%-8px)] w-full text-node-region/60" :viewBox="`0 0 ${Math.max(8, Math.min(240, Math.round(width / 3)))} 1`" preserveAspectRatio="none">
        <path :d="wave" stroke="currentColor" stroke-width="0.6" fill="none" vector-effect="non-scaling-stroke" />
      </svg>
      <span v-for="(x, i) in repeats" :key="i" class="pointer-events-none absolute top-0 bottom-0 w-px bg-white/40" :style="{ left: x + 'px' }">
        <span class="absolute top-0.5 left-0.5 opacity-70"><component :is="clip.mode === 'loop' ? Repeat : ArrowLeftRight" :size="9" /></span>
      </span>
      <div class="pointer-events-none relative flex min-w-0 items-center gap-2 px-2.5">
        <component :is="icon" :size="14" class="shrink-0" />
        <span class="truncate text-md font-strong">{{ clip.name }}</span>
        <span v-if="look === 'region'" class="shrink-0 rounded-xs bg-black/15 px-1 text-sm font-strong">LIVE OUTPUT</span>
        <component :is="clip.mode === 'loop' ? Repeat : ArrowLeftRight" v-else-if="clip.mode !== 'once'" :size="10" class="shrink-0 opacity-70" />
        <span v-if="clip.speed !== 1" class="shrink-0 text-sm opacity-70">{{ clip.speed }}×</span>
      </div>
      <template v-if="!locked">
        <div data-edge="in" class="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l-sm group-hover:bg-warning/50 hover:!bg-warning" :class="selected && 'bg-warning/70'" title="Drag to trim the start" />
        <div data-edge="out" class="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-sm group-hover:bg-warning/50 hover:!bg-warning" :class="selected && 'bg-warning/70'" title="Drag to trim the end" />
      </template>
    </div>
  </EntityMenu>
</template>
