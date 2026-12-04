<script setup lang="ts">
import { Search, X } from 'lucide-vue-next'
const model = defineModel<string>({ default: '' })
defineProps<{ placeholder?: string }>()
</script>
<template>
  <label class="flex flex-1 min-w-0 items-center gap-1.5 h-6 rounded-sm border border-muted bg-surface px-2 focus-within:border-accent-border">
    <Search :size="12" class="text-fg-muted shrink-0" />
    <input v-model="model" :placeholder="placeholder ?? 'Search…'" class="flex-1 min-w-0 bg-transparent text-sm text-fg placeholder:text-fg-muted outline-none" @keydown.escape="model = ''; ($event.target as HTMLInputElement).blur()" />
    <button v-if="model" class="text-fg-muted hover:text-fg" @click="model = ''"><X :size="10" /></button>
  </label>
</template>
