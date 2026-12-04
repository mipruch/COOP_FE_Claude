<script setup lang="ts">
import AppToolbar from './shell/AppToolbar.vue'
import DockHost from './shell/DockHost.vue'
import ShortcutsHelp from './shell/ShortcutsHelp.vue'
import ToastHost from './ui/ToastHost.vue'
import DialogHost from './ui/DialogHost.vue'
import CommandPalette from './modules/palette/CommandPalette.vue'
import ModeratorPanel from './modules/palette/ModeratorPanel.vue'
</script>
<template>
  <div class="flex h-full flex-col">
    <AppToolbar />
    <main class="relative min-h-0 flex-1"><DockHost /></main>
    <CommandPalette />
    <ModeratorPanel />
    <ShortcutsHelp />
    <DialogHost />
    <ToastHost />
  </div>
</template>
