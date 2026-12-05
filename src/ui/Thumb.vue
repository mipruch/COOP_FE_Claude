<script setup lang="ts">
// 48×27 media thumbnail (video poster frame, image, or audio glyph)
import { computed } from 'vue'
import { AudioLines, ListVideo, Film, ImageOff, MonitorPlay } from 'lucide-vue-next'
import { thumbFor } from '@/core/thumbs'
const p = withDefaults(defineProps<{ url?: string; kind?: 'video' | 'audio' | 'image' | 'playlist' | 'timeline' | 'region' | 'missing'; w?: number; h?: number }>(), { w: 48, h: 27, kind: 'video' })
const src = computed(() => (p.kind === 'video' || p.kind === 'image' ? thumbFor(p.url) : undefined))
</script>
<template>
  <div class="shrink-0 overflow-hidden rounded-xs bg-surface flex items-center justify-center text-fg-muted" :style="{ width: w + 'px', height: h + 'px' }">
    <img v-if="src" :src="src" class="size-full object-cover" draggable="false" alt="" />
    <AudioLines v-else-if="kind === 'audio'" :size="14" />
    <ListVideo v-else-if="kind === 'playlist'" :size="14" class="text-accent" />
    <Film v-else-if="kind === 'timeline'" :size="14" class="text-node-timeline" />
    <MonitorPlay v-else-if="kind === 'region'" :size="14" class="text-node-region" />
    <ImageOff v-else-if="kind === 'missing'" :size="14" class="text-danger" />
    <div v-else class="size-full bg-gradient-to-br from-[#7c4dff] via-[#ff6f91] to-[#26c6da] opacity-60" />
  </div>
</template>
