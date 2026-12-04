<script setup lang="ts">
// Timecode input (HH:MM:SS:FF). Value is in seconds; display, typing, scrub and ↑/↓ work in frames of `fps`.
// Accepts "HH:MM:SS:FF", "MM:SS:FF", "SS:FF", plain frames ("125") or a relative "+10" / "-5" (frames).
import { ref, watch } from 'vue'
import { fmtTC, parseTC } from '@/core/resolve'
const p = withDefaults(defineProps<{ modelValue: number; fps?: number; label?: string; min?: number; max?: number; testid?: string }>(), { fps: 25 })
const emit = defineEmits<{ 'update:modelValue': [number]; commit: [number] }>()
const draft = ref(fmtTC(p.modelValue, p.fps))
watch(() => [p.modelValue, p.fps], () => (draft.value = fmtTC(p.modelValue, p.fps)))
const snap = (v: number) => Math.round(v * p.fps) / p.fps
const clamp = (v: number) => snap(Math.min(p.max ?? Infinity, Math.max(p.min ?? 0, v)))
function set(v: number) { const c = clamp(v); if (c !== p.modelValue) { emit('update:modelValue', c); emit('commit', c) } draft.value = fmtTC(c, p.fps) }
function commitText() {
  const t = draft.value.trim()
  const rel = /^([+-])(\d+)$/.exec(t)
  const v = rel ? p.modelValue + (rel[1] === '+' ? 1 : -1) * Number(rel[2]) / p.fps : parseTC(t, p.fps)
  if (v === null) draft.value = fmtTC(p.modelValue, p.fps)
  else set(v)
}
function scrub(e: PointerEvent) {
  const x0 = e.clientX, v0 = p.modelValue
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => emit('update:modelValue', clamp(v0 + Math.round((ev.clientX - x0) / 2) * (ev.shiftKey ? 1 : 1 / p.fps)))
  const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); emit('commit', p.modelValue) }
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', up)
}
function key(e: KeyboardEvent) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  e.preventDefault()
  set(p.modelValue + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 1 / p.fps)) // frame, Shift = 1 s
}
</script>
<template>
  <label class="flex flex-1 min-w-0 items-center gap-1.5 h-6 rounded-sm border border-muted bg-surface px-1.5 focus-within:border-accent-border hover:border-[#4a4a4a]" :title="`Timecode HH:MM:SS:FF at ${fps} fps — type +10 / -10 to nudge by frames`">
    <span v-if="label" class="text-sm text-fg-muted cursor-ew-resize shrink-0 select-none" @pointerdown.prevent="scrub">{{ label }}</span>
    <input v-model="draft" :data-testid="testid" class="flex-1 min-w-0 bg-transparent text-md text-fg outline-none tabular" @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown="key" @blur="commitText" />
  </label>
</template>
