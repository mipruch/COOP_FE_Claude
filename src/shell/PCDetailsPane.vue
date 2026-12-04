<script setup lang="ts">
import { computed } from 'vue'
import { Server } from 'lucide-vue-next'
import { useRuntime } from '@/core/store/runtime'
import EmptyState from '@/ui/EmptyState.vue'
import { DETAILS } from './details'
const rt = useRuntime()
const pc = computed(() => rt.lastByKind.pc ?? { kind: 'pc' as const, id: 'pc_hd' })
</script>
<template>
  <div class="h-full overflow-auto" data-testid="pc-details">
    <component :is="DETAILS.pc" v-if="pc" :key="pc.id" :entity-id="pc.id" />
    <EmptyState v-else title="No PC selected"><template #icon><Server :size="20" class="text-fg-muted" /></template></EmptyState>
  </div>
</template>
