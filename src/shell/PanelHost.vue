<script setup lang="ts">
import type { IDockviewPanelProps } from 'dockview-vue'
import { panelDef } from './panels'
const props = defineProps<{ params: IDockviewPanelProps<{ panel: string }> }>()
const def = panelDef(props.params.params.panel)
</script>
<template>
  <div class="h-full w-full overflow-hidden" :data-panel="params.params.panel" :data-testid="`panel-${params.params.panel}`">
    <component :is="def.component" v-if="def" />
  </div>
</template>
