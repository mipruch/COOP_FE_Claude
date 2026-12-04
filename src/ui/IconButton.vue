<script setup lang="ts">
import { cn } from './cn'
defineProps<{ title?: string; active?: boolean; size?: number; bordered?: boolean; disabled?: boolean }>()
</script>
<template>
  <button type="button" :title="title" :aria-label="title" :disabled="disabled"
    :class="cn('inline-flex items-center justify-center rounded-sm text-fg-muted hover:bg-hover hover:text-fg shrink-0 disabled:opacity-40',
      bordered && 'bg-surface border border-muted', active && 'bg-accent-subtle text-accent hover:text-accent')"
    :style="{ width: (size ?? 24) + 'px', height: (size ?? 24) + 'px' }">
    <slot />
  </button>
</template>
