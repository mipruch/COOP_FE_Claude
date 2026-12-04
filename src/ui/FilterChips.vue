<script setup lang="ts" generic="T extends string">
// DS "Filter Chip": All 6 · Online 3 · Offline 2
const model = defineModel<T>({ required: true })
defineProps<{ options: { value: T; label: string; count?: number }[]; testid?: string }>()
</script>
<template>
  <div class="flex flex-wrap gap-1.5">
    <button v-for="o in options" :key="o.value" type="button" :aria-pressed="model === o.value" :data-testid="testid && `${testid}-${o.value}`"
      :class="['h-5 rounded-sm px-2 text-sm border transition-colors', model === o.value ? 'bg-muted border-muted text-fg font-strong' : 'border-muted text-fg-muted hover:text-fg hover:bg-hover']"
      @click="model = o.value">{{ o.label }}<span v-if="o.count != null" class="ml-1 opacity-70">{{ o.count }}</span></button>
  </div>
</template>
