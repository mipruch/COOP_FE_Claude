<script setup lang="ts">
// DS "Button" / "Toolbar Button": surface + hairline border; variants for accent & danger.
import { cn } from './cn'
const p = withDefaults(defineProps<{ variant?: 'default' | 'ghost' | 'accent' | 'primary' | 'danger' | 'warning'; size?: 'sm' | 'md'; active?: boolean; disabled?: boolean }>(), { variant: 'default', size: 'sm' })
const V = {
  default: 'bg-surface border border-muted text-fg hover:bg-muted',
  ghost: 'text-fg-muted hover:bg-hover hover:text-fg',
  accent: 'bg-accent-subtle text-accent font-strong hover:bg-accent/25',
  primary: 'bg-accent text-white font-strong hover:bg-accent/85',
  danger: 'bg-danger-subtle text-danger font-strong hover:bg-danger/25',
  warning: 'bg-warning-subtle text-warning font-strong hover:bg-warning/25',
}
</script>
<template>
  <button type="button" :disabled="p.disabled"
    :class="cn('inline-flex items-center justify-center gap-1.5 rounded-sm whitespace-nowrap select-none transition-colors disabled:opacity-40 disabled:pointer-events-none',
      p.size === 'sm' ? 'h-6 px-2 text-sm' : 'h-7 px-2.5 text-md', V[p.variant], p.active && 'bg-accent-subtle text-accent border-accent-border')">
    <slot />
  </button>
</template>
