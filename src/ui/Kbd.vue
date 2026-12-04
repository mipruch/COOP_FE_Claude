<script setup lang="ts">
import { shortcutLabel } from '@/core/commands'
const p = defineProps<{ keys?: string | string[]; text?: string }>()
</script>
<template>
  <kbd class="inline-flex items-center justify-center rounded-xs border border-muted bg-bg px-1 py-0.5 text-sm text-fg-muted font-sans leading-none whitespace-nowrap">{{ p.text ?? shortcutLabel(p.keys) }}</kbd>
</template>
