<script setup lang="ts">
// DS "Number Field": axis label (X/Y/Z/W/H) + unit. Drag the label to scrub, type to set.
import { ref, watch } from 'vue'
const p = withDefaults(defineProps<{ modelValue: number; label?: string; unit?: string; step?: number; min?: number; max?: number; precision?: number }>(), { step: 1, precision: 2 })
const emit = defineEmits<{ 'update:modelValue': [number]; commit: [number] }>()
const fmt = (v: number) => String(Number(v.toFixed(p.precision)))
const draft = ref(fmt(p.modelValue))
watch(() => p.modelValue, (v) => (draft.value = fmt(v)))
const clamp = (v: number) => Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v))
function commitText() {
  const v = Number(draft.value.replace(',', '.'))
  if (Number.isFinite(v) && clamp(v) !== p.modelValue) { emit('update:modelValue', clamp(v)); emit('commit', clamp(v)) } else draft.value = fmt(p.modelValue)
}
function scrub(e: PointerEvent) {
  const x0 = e.clientX, v0 = p.modelValue
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => emit('update:modelValue', clamp(Number((v0 + (ev.clientX - x0) * p.step * (ev.shiftKey ? 10 : 1)).toFixed(p.precision))))
  const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); emit('commit', p.modelValue) }
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', up)
}
function key(e: KeyboardEvent) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  e.preventDefault()
  const v = clamp(p.modelValue + (e.key === 'ArrowUp' ? 1 : -1) * p.step * (e.shiftKey ? 10 : 1))
  emit('update:modelValue', v); emit('commit', v)
}
</script>
<template>
  <label class="flex flex-1 min-w-0 items-center gap-1.5 h-6 rounded-sm border border-muted bg-surface px-1.5 focus-within:border-accent-border hover:border-[#4a4a4a]">
    <span v-if="label" class="text-sm text-fg-muted cursor-ew-resize shrink-0 select-none" @pointerdown.prevent="scrub">{{ label }}</span>
    <input v-model="draft" inputmode="decimal" class="flex-1 min-w-0 bg-transparent text-md text-fg outline-none tabular" @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown="key" @blur="commitText" />
    <span v-if="unit" class="text-sm text-fg-muted shrink-0">{{ unit }}</span>
  </label>
</template>
