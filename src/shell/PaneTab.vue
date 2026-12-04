<script setup lang="ts">
// Figma "Pane Tab": 12px, active = semibold white + 1px accent underline, inactive = muted.
import { computed, onBeforeUnmount, ref } from 'vue'
import type { IDockviewPanelHeaderProps } from 'dockview-vue'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { byId } from '@/core/resolve'
const props = defineProps<{ params: IDockviewPanelHeaderProps }>()
const api = props.params.api
const active = ref(api.isActive)
const d = api.onDidActiveChange((e) => (active.value = e.isActive))
onBeforeUnmount(() => d.dispose())
const pj = useProject()
const rt = useRuntime()
const title = computed(() => {
  if (api.id === 'timeline') {
    const id = rt.openTimeline[rt.openTimeline.length - 1]
    return `Timeline – ${byId(pj.doc.timelines, id)?.name ?? ''}`
  }
  return api.title ?? api.id
})
</script>
<template>
  <div :data-testid="`tab-${api.id}`" :class="['flex h-[30px] items-center px-2 text-md whitespace-nowrap border-b', active ? 'border-accent text-fg font-strong' : 'border-transparent text-fg-muted hover:text-fg']"
    @mousedown.middle.prevent="api.close()">{{ title }}</div>
</template>
