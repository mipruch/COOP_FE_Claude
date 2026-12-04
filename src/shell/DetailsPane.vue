<script setup lang="ts">
// Details of the primary selection. If a dedicated PC Details pane is open (Mapping
// workspace), PCs show there and this pane keeps the last non-PC object (Figma 78:2286).
import { computed } from 'vue'
import { MousePointerClick } from 'lucide-vue-next'
import { useRuntime } from '@/core/store/runtime'
import EmptyState from '@/ui/EmptyState.vue'
import { DETAILS } from './details'
import { hasPanel, dockApi } from './dock'

const rt = useRuntime()
const target = computed(() => {
  void dockApi.value
  const p = rt.primary
  if (p?.kind === 'pc' && hasPanel('pcDetails')) {
    const others = [...rt.selection].reverse().find((s) => s.kind !== 'pc')
    return others ?? (['region', 'group', 'asset', 'clip'] as const).map((k) => rt.lastByKind[k]).find(Boolean) ?? null
  }
  return p
})
</script>
<template>
  <div class="h-full overflow-auto" data-testid="details">
    <component :is="DETAILS[target.kind]" v-if="target && DETAILS[target.kind]" :key="target.kind + target.id" :entity-id="target.id" />
    <EmptyState v-else title="Nothing selected" hint="Select a clip, asset, PC or region to see its properties.">
      <template #icon><MousePointerClick :size="20" class="text-fg-muted mb-1" /></template>
    </EmptyState>
  </div>
</template>
