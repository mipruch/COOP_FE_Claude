<script setup lang="ts">
// Figma "Pane Tab": 12px, active = semibold white + 1px accent underline, inactive = muted.
import { computed, onBeforeUnmount, ref } from 'vue'
import type { IDockviewPanelHeaderProps } from 'dockview-vue'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { byId } from '@/core/resolve'
import { X } from 'lucide-vue-next'
const props = defineProps<{ params: IDockviewPanelHeaderProps }>()
const api = props.params.api
// "active" = the visible tab of its group (Figma underlines it in every group, focused or not)
const active = ref(api.isVisible)
const d = api.onDidVisibilityChange((e) => (active.value = e.isVisible))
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
  <div :data-testid="`tab-${api.id}`" :class="['group/tab flex h-[30px] items-center gap-1 px-2 text-md whitespace-nowrap border-b', active ? 'border-accent text-fg font-strong' : 'border-transparent text-fg-muted hover:text-fg']"
    @mousedown.middle.prevent="api.close()">
    {{ title }}
    <!-- close (reopen from the toolbar's Panels & layout menu) -->
    <button :data-testid="`tab-close-${api.id}`" title="Close panel (middle-click the tab)" :class="['flex size-4 items-center justify-center rounded-xs font-normal text-fg-muted hover:bg-hover hover:text-fg', active ? 'opacity-60 group-hover/tab:opacity-100' : 'opacity-0 group-hover/tab:opacity-100']"
      @mousedown.stop @click.stop="api.close()"><X :size="10" /></button>
  </div>
</template>
