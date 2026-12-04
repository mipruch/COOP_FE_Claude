<script setup lang="ts">
// DS "Text Input": commits on Enter/blur (one undo step), Esc reverts.
import { ref, watch } from 'vue'
const p = defineProps<{ modelValue: string; prefix?: string; placeholder?: string; mono?: boolean; readonly?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [string]; commit: [string] }>()
const draft = ref(p.modelValue)
watch(() => p.modelValue, (v) => (draft.value = v))
function commit() { if (draft.value !== p.modelValue) { emit('update:modelValue', draft.value); emit('commit', draft.value) } }
</script>
<template>
  <label class="flex items-center gap-1.5 h-7 rounded-sm border border-muted bg-surface px-2 focus-within:border-accent-border hover:border-[#4a4a4a]">
    <span v-if="prefix" class="text-sm text-fg-muted shrink-0">{{ prefix }}</span>
    <input v-model="draft" :readonly="readonly" :placeholder="placeholder" :class="['flex-1 min-w-0 bg-transparent text-md text-fg outline-none', mono && 'tabular']"
      @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown.escape="draft = modelValue; ($event.target as HTMLInputElement).blur()" @blur="commit" />
    <slot />
  </label>
</template>
