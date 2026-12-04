<script setup lang="ts">
import { DockviewVue, type DockviewReadyEvent } from 'dockview-vue'
import { onBeforeUnmount } from 'vue'
import { useRuntime } from '@/core/store/runtime'
import { dockApi, loadWorkspace } from './dock'
import PaneTab from './PaneTab.vue'
import PanelHost from './PanelHost.vue'

const rt = useRuntime()
const theme = { name: 'coop', className: 'dockview-theme-coop', gap: 0, colorScheme: 'dark' as const }
const disposers: { dispose(): void }[] = []
function onReady(e: DockviewReadyEvent) {
  dockApi.value = e.api
  disposers.push(e.api.onDidActivePanelChange((ev) => { if (ev.panel) rt.focusedPanel = ev.panel.id }))
  requestAnimationFrame(() => loadWorkspace(rt.workspace))
}
onBeforeUnmount(() => disposers.forEach((d) => d.dispose()))
</script>
<template>
  <DockviewVue class="h-full w-full" :theme="theme" :single-tab-mode="'default'" @ready="onReady">
    <template #panel-panel="props"><PanelHost :params="props" /></template>
    <template #defaultTab="props"><PaneTab :params="props" /></template>
  </DockviewVue>
</template>
