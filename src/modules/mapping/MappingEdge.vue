<script setup lang="ts">
// Mapping edge (output → region): grey; accent on the selected signal path; amber when the
// resolutions differ (tooltip); dashed red when the PC is offline. Right-click: Disconnect / Edit crop.
import { computed } from 'vue'
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@vue-flow/core'
import EntityMenu from '@/ui/EntityMenu.vue'
import type { EdgeData } from './graph'

const p = defineProps<EdgeProps<EdgeData & { hl?: boolean; dim?: boolean; selected?: boolean }>>()
const path = computed(() => getBezierPath(p))
const style = computed(() => {
  const d = p.data
  const stroke = d.offline ? 'var(--color-danger)' : d.mismatch ? 'var(--color-warning)' : d.hl || d.selected ? 'var(--color-accent)' : 'var(--color-fg-muted)'
  return { stroke, strokeWidth: d.selected ? 3 : d.hl ? 2 : 1.5, strokeDasharray: d.offline ? '6 4' : undefined, opacity: d.dim ? 0.25 : d.hl || d.selected || d.offline || d.mismatch ? 1 : 0.6 }
})
const tip = computed(() => [p.data.offline && 'PC is offline – this output shows nothing', p.data.mismatch].filter(Boolean).join('\n') || 'Right-click to disconnect or edit the crop')
</script>

<template>
  <EntityMenu :entity="{ kind: 'mapping', id }">
    <g>
      <title>{{ tip }}</title>
      <BaseEdge :id="id" :path="path[0]" :style="style" :interaction-width="16" />
    </g>
  </EntityMenu>
  <EdgeLabelRenderer v-if="data.mismatch || data.offline">
    <div class="nodrag nopan absolute rounded-full px-1.5 text-sm font-strong pointer-events-auto"
      :class="data.offline ? 'bg-danger-subtle text-danger' : 'bg-warning-subtle text-warning'"
      :style="{ transform: `translate(-50%, -50%) translate(${path[1]}px, ${path[2]}px)` }" :title="tip">{{ data.offline ? 'offline' : '≠ size' }}</div>
  </EdgeLabelRenderer>
</template>
