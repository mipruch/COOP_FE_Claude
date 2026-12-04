<script setup lang="ts">
// DS "Type Tag": object type label in type colour (Clip, Region, Region Group, PC…)
import Pill, { type Tone } from './Pill.vue'
const p = defineProps<{ kind: string }>()
const M: Record<string, [Tone, string]> = {
  clip: ['timeline', 'Clip'], timeline: ['timeline', 'Timeline'], region: ['region', 'Region'], group: ['group', 'Region Group'],
  pc: ['accent', 'PC'], asset: ['asset', 'Media Asset'], cue: ['cue', 'Cue'], playlist: ['playlist', 'Playlist'], display: ['muted', 'Display'],
  layer: ['timeline', 'Layer'], playlistItem: ['playlist', 'Playlist Item'], folder: ['muted', 'Folder'], mapping: ['accent', 'Mapping'], output: ['accent', 'Output'],
}
</script>
<template><Pill square :tone="(M[p.kind] ?? ['muted'])[0]"><slot>{{ (M[p.kind] ?? [, p.kind])[1] }}</slot></Pill></template>
