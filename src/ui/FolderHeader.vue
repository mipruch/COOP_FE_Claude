<script setup lang="ts">
// DS "Folder Header": chevron · folder · name · alert pill · count. Drop-target state for drag & drop.
import { ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-vue-next'
import Pill from './Pill.vue'
const p = defineProps<{ name: string; open: boolean; count?: string; alert?: string; alertTone?: 'danger' | 'warning'; color?: string; dropTarget?: boolean; selected?: boolean }>()
defineEmits<{ toggle: [] }>()
</script>
<template>
  <div role="treeitem" :aria-expanded="open" tabindex="0"
    :class="['group flex h-6 w-full items-center gap-1.5 rounded-sm px-1.5 py-1 hover:bg-hover', dropTarget && 'bg-accent-subtle outline outline-1 outline-dashed outline-accent-border', selected && 'bg-accent-subtle']"
    @click="$emit('toggle')" @keydown.right.prevent="!open && $emit('toggle')" @keydown.left.prevent="open && $emit('toggle')">
    <component :is="open ? ChevronDown : ChevronRight" :size="12" class="text-fg-muted shrink-0" />
    <component :is="open ? FolderOpen : Folder" :size="12" class="shrink-0" :style="{ color: color ?? 'var(--color-fg-muted)' }" />
    <span class="flex-1 min-w-0 truncate text-md font-strong text-left"><slot name="name">{{ name }}</slot></span>
    <Pill v-if="alert" :tone="alertTone ?? 'danger'" dot data-testid="folder-alert">{{ alert }}</Pill>
    <span v-if="count" class="text-sm text-fg-muted whitespace-nowrap">{{ count }}</span>
  </div>
</template>
