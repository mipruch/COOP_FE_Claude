<script setup lang="ts">
// generic rounded badge; tones map to DS status colours
import { cn } from './cn'
export type Tone = 'success' | 'danger' | 'warning' | 'accent' | 'muted' | 'region' | 'group' | 'timeline' | 'asset' | 'cue' | 'playlist'
const p = withDefaults(defineProps<{ tone?: Tone; dot?: boolean; square?: boolean }>(), { tone: 'muted' })
const T: Record<Tone, string> = {
  success: 'bg-success-subtle text-success', danger: 'bg-danger-subtle text-danger', warning: 'bg-warning-subtle text-warning',
  accent: 'bg-accent-subtle text-accent', muted: 'bg-surface text-fg-muted', region: 'bg-node-region-subtle text-node-region',
  group: 'bg-node-group-subtle text-node-group', timeline: 'bg-node-timeline-subtle text-node-timeline', asset: 'bg-node-asset-subtle text-[#ff6fb0]',
  cue: 'bg-node-cue-subtle text-[#ff7b7b]', playlist: 'bg-node-playlist-subtle text-accent',
}
</script>
<template>
  <span :class="cn('inline-flex items-center gap-1 px-1.5 py-0.5 text-sm font-strong leading-none whitespace-nowrap shrink-0', p.square ? 'rounded-xs' : 'rounded-full', T[p.tone])">
    <span v-if="p.dot" class="size-1.5 rounded-full bg-current" />
    <slot />
  </span>
</template>
