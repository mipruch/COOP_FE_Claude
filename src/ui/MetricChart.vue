<script setup lang="ts">
// DS "Metric Chart": last 60 s area chart with grid
import { computed } from 'vue'
const p = defineProps<{ data: number[]; max: number; color: string; fill: string; title: string; maxLabel: string }>()
const W = 300, H = 60
const path = computed(() => {
  const n = Math.max(2, p.data.length)
  const pts = p.data.map((v, i) => `${(i / (n - 1)) * W},${H - Math.min(1, v / p.max) * H}`)
  return { line: `M${pts.join(' L')}`, area: `M0,${H} L${pts.join(' L')} L${W},${H} Z` }
})
</script>
<template>
  <div>
    <div class="flex justify-between text-sm text-fg-muted mb-1"><span>{{ title }}</span><span>{{ maxLabel }}</span></div>
    <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="w-full h-16 border border-muted rounded-xs bg-bg">
      <g stroke="rgb(255 255 255 / .05)"><line v-for="i in 5" :key="i" :x1="(i * W) / 6" :x2="(i * W) / 6" y1="0" :y2="H" /><line v-for="i in 3" :key="'h' + i" x1="0" :x2="W" :y1="(i * H) / 4" :y2="(i * H) / 4" /></g>
      <path :d="path.area" :fill="fill" /><path :d="path.line" :stroke="color" stroke-width="1.5" fill="none" vector-effect="non-scaling-stroke" />
    </svg>
    <div class="flex justify-between text-sm text-fg-muted mt-1"><span>60 s</span><span>0</span></div>
  </div>
</template>
