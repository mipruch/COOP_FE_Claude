<script setup lang="ts" generic="T extends string">
// DS "Segment" (e.g. Preview|Live, Once & Hold|Ping-Pong|Loop, Fit|Fill|Stretch|Original)
import type { Component } from 'vue'
import { cn } from './cn'
const model = defineModel<T>({ required: true })
const p = defineProps<{ options: { value: T; label: string; icon?: Component; testid?: string }[]; stretch?: boolean; variant?: 'surface' | 'plain' }>()
</script>
<template>
  <div role="radiogroup" :class="cn('flex gap-0.5 rounded-sm p-0.5', p.variant !== 'plain' && 'bg-surface', p.stretch && 'w-full')">
    <button v-for="o in p.options" :key="o.value" type="button" role="radio" :aria-checked="model === o.value" :data-testid="o.testid"
      :class="cn('flex items-center justify-center gap-1 rounded-xs px-2 py-1 text-sm whitespace-nowrap transition-colors', p.stretch && 'flex-1',
        model === o.value ? 'bg-muted text-fg font-strong' : 'text-fg-muted hover:text-fg hover:bg-hover')"
      @click="model = o.value">
      <component :is="o.icon" v-if="o.icon" :size="12" />{{ o.label }}
    </button>
  </div>
</template>
