<script setup lang="ts">
// DS "Sync Badge": Synced / distributing % / Missing on N PC
import { Check, HardDriveUpload, TriangleAlert, Clock } from 'lucide-vue-next'
import Pill from './Pill.vue'
const p = defineProps<{ state: 'synced' | 'distributing' | 'missing' | 'queued' | 'transcoding'; progress?: number; missing?: number; label?: string }>()
</script>
<template>
  <Pill v-if="p.state === 'synced'" tone="success"><Check :size="10" />{{ p.label ?? 'Synced' }}</Pill>
  <Pill v-else-if="p.state === 'distributing'" tone="accent"><HardDriveUpload :size="10" />{{ Math.round((p.progress ?? 0) * 100) }} %</Pill>
  <Pill v-else-if="p.state === 'transcoding'" tone="warning"><Clock :size="10" />{{ p.label ?? 'Transcoding' }}</Pill>
  <Pill v-else-if="p.state === 'queued'" tone="muted"><Clock :size="10" />{{ p.label ?? 'Queued' }}</Pill>
  <Pill v-else tone="danger"><TriangleAlert :size="10" />{{ p.label ?? `Missing on ${p.missing ?? 1} PC` }}</Pill>
</template>
