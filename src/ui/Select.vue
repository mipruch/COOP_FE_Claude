<script setup lang="ts">
// DS "Select" on Reka Select
import { SelectContent, SelectItem, SelectItemText, SelectPortal, SelectRoot, SelectTrigger, SelectValue, SelectViewport, SelectGroup, SelectLabel } from 'reka-ui'
import { ChevronDown } from 'lucide-vue-next'
const model = defineModel<string>({ required: true })
defineProps<{ options: { value: string; label: string; group?: string; disabled?: boolean }[]; placeholder?: string; testid?: string }>()
</script>
<template>
  <SelectRoot v-model="model">
    <SelectTrigger :data-testid="testid" class="flex h-7 w-full min-w-0 items-center justify-between gap-2 rounded-sm border border-muted bg-surface px-2 text-md text-fg hover:border-[#4a4a4a] focus:border-accent-border outline-none">
      <SelectValue :placeholder="placeholder ?? 'Select…'" class="truncate" />
      <ChevronDown :size="12" class="text-fg-muted shrink-0" />
    </SelectTrigger>
    <SelectPortal>
      <SelectContent position="popper" :side-offset="4" class="z-[100] min-w-[var(--reka-select-trigger-width)] max-h-72 overflow-hidden rounded-md border border-muted bg-surface shadow-xl">
        <SelectViewport class="p-1">
          <template v-for="(o, i) in options" :key="o.value">
            <SelectLabel v-if="o.group && (i === 0 || options[i - 1].group !== o.group)" class="px-2 pt-1.5 pb-1 text-sm text-fg-muted">{{ o.group }}</SelectLabel>
            <SelectItem :value="o.value" :disabled="o.disabled" class="flex h-6 items-center rounded-xs px-2 text-md text-fg outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40 data-[state=checked]:font-strong">
              <SelectItemText>{{ o.label }}</SelectItemText>
            </SelectItem>
          </template>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
