<script setup lang="ts">
// DS "Slider Field": label · track · value box. Emits live updates + commit on release.
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui'
import { computed } from 'vue'
const p = withDefaults(defineProps<{ modelValue: number; label?: string; min?: number; max?: number; step?: number; unit?: string; showValue?: boolean; compact?: boolean }>(), { min: 0, max: 1, step: 0.01, unit: '%', showValue: true })
const emit = defineEmits<{ 'update:modelValue': [number]; commit: [number] }>()
const arr = computed({ get: () => [p.modelValue], set: (v: number[]) => emit('update:modelValue', v[0]) })
const shown = computed(() => (p.unit === '%' ? Math.round((p.modelValue / p.max) * 100) : p.modelValue))
</script>
<template>
  <div class="flex items-center gap-2 min-w-0">
    <span v-if="label" class="text-sm text-fg-muted shrink-0" :class="compact ? '' : 'w-20'">{{ label }}</span>
    <SliderRoot v-model="arr" :min="min" :max="max" :step="step" class="relative flex flex-1 items-center h-4 min-w-12 touch-none" @value-commit="(v: number[]) => emit('commit', v[0])">
      <SliderTrack class="relative h-1 flex-1 rounded-full bg-muted"><SliderRange class="absolute h-full rounded-full bg-accent" /></SliderTrack>
      <SliderThumb class="block size-3 rounded-full bg-white shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" :aria-label="label" />
    </SliderRoot>
    <span v-if="showValue" :class="['text-sm tabular text-fg shrink-0 text-right', compact ? 'w-8 text-fg-muted' : 'w-12 rounded-sm border border-muted bg-surface px-1.5 py-1']">{{ shown }} {{ unit === '%' ? '%' : unit }}</span>
  </div>
</template>
