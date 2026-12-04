<script setup lang="ts">
// Panel body: toolbar row + scrollable content, consistent paddings (Figma panes: 8px)
withDefaults(defineProps<{ padded?: boolean }>(), { padded: true })
</script>
<template>
  <div class="flex h-full min-h-0 flex-col bg-bg text-fg">
    <div v-if="$slots.toolbar" class="flex shrink-0 items-center gap-1.5 px-2 pt-1 pb-2"><slot name="toolbar" /></div>
    <div :class="['min-h-0 flex-1 overflow-auto', padded && 'px-2 pb-2']"><slot /></div>
    <div v-if="$slots.footer" class="flex shrink-0 items-center gap-2 border-t border-muted px-2 h-8 text-sm text-fg-muted"><slot name="footer" /></div>
  </div>
</template>
