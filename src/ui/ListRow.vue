<script setup lang="ts">
// DS list item states: Default / Hover / Selected (accent-subtle + accent border). 44px by default.
import { cn } from './cn'
const p = withDefaults(defineProps<{ selected?: boolean; height?: number; stripe?: string; dim?: boolean; playing?: boolean }>(), { height: 44 })
</script>
<template>
  <div role="option" :aria-selected="!!p.selected" tabindex="-1"
    :class="cn('relative flex w-full items-center gap-2 rounded-sm border border-transparent px-2 text-left hover:bg-hover',
      p.selected && 'bg-accent-subtle border-accent-border hover:bg-accent-subtle', p.dim && 'opacity-60', p.playing && 'bg-accent-subtle')"
    :style="{ minHeight: p.height + 'px' }">
    <span v-if="p.stripe" class="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full" :style="{ background: p.stripe }" />
    <slot />
  </div>
</template>
