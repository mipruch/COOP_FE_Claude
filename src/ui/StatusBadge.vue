<script setup lang="ts">
// DS "Status Badge": colour + text (+dot) – never colour alone (ch. 6.7.6)
import Pill from './Pill.vue'
import type { PCStatus } from '@/core/model'
const p = defineProps<{ status: PCStatus; label?: string }>()
const tone = { online: 'success', offline: 'danger', warning: 'warning', booting: 'accent' } as const
const text = { online: 'Online', offline: 'Offline', warning: 'Warning', booting: 'Restarting…' }
</script>
<template><Pill :tone="tone[p.status]" dot :data-status="p.status">{{ p.label ?? text[p.status] }}</Pill></template>
