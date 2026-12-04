<script setup lang="ts">
// Details › Cue (Figma 52:1330): name, time, colour and what happens when playback reaches it.
import { computed } from 'vue'
import { Flag, Pause, Play, Repeat, Square } from 'lucide-vue-next'
import type { Cue, CueAction } from '@/core/model'
import { byId, fmtTime } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import TypeTag from '@/ui/TypeTag.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import NumberField from '@/ui/NumberField.vue'
import Segment from '@/ui/Segment.vue'
import Button from '@/ui/Button.vue'
import EmptyState from '@/ui/EmptyState.vue'
import { roundFrame } from './ops'
import { timelineOfCue } from './state'
import { seek } from './index'

const COLORS = ['#FFE054', '#C42E2E', '#548AFF', '#2EC4A6', '#A178FF', '#FF6FB0']
const p = defineProps<{ entityId?: string }>()
const pj = useProject()
const tl = computed(() => (p.entityId ? timelineOfCue(pj.doc, p.entityId) : undefined))
const cue = computed(() => byId(tl.value?.cues ?? [], p.entityId))
function set(label: string, fn: (q: Cue) => void, coalesce?: string) {
  const tid = tl.value?.id
  pj.commit(`${label} – ${cue.value?.name}`, (d) => { const q = byId(byId(d.timelines, tid)?.cues ?? [], p.entityId); if (q) fn(q) }, coalesce ? { coalesce: `cue-${coalesce}-${p.entityId}` } : {})
}
const action = computed({ get: () => cue.value?.action ?? 'none', set: (a: CueAction) => set('Cue action', (q) => { q.action = a; if (a === 'jump') q.jumpTo ??= 0 }) })
</script>

<template>
  <div v-if="cue && tl" class="flex flex-col gap-1.5 px-2 pb-4 pt-2" data-testid="details-cue">
    <div><TypeTag kind="cue" /></div>
    <div class="text-lg font-strong truncate">{{ cue.name }}</div>
    <span class="text-sm text-fg-muted">Name</span>
    <TextField :model-value="cue.name" @commit="(v) => set('Rename cue', (q) => { q.name = v.trim() || q.name })" />
    <span class="text-sm text-fg-muted">Time <span class="tabular">({{ fmtTime(cue.time, true) }})</span></span>
    <NumberField unit="s" :min="0" :step="0.04" :model-value="cue.time" @update:model-value="(v) => set('Move cue', (q) => { q.time = roundFrame(Math.max(0, v)) }, 'time')" />
    <PropertyRow label="Colour">
      <div class="flex gap-1.5">
        <button v-for="c in COLORS" :key="c" :title="c" :class="['size-4 rounded-xs', (cue.color ?? COLORS[0]).toLowerCase() === c.toLowerCase() && 'outline outline-1 outline-offset-1 outline-white']" :style="{ background: c }" @click="set('Cue colour', (q) => { q.color = c })" />
      </div>
    </PropertyRow>
    <SectionTitle title="Cue Options" />
    <span class="text-sm text-fg-muted">When playback reaches this cue</span>
    <Segment v-model="action" stretch :options="[
      { value: 'none', label: 'Marker', icon: Flag, testid: 'cue-action-none' }, { value: 'jump', label: 'Move to Time', icon: Repeat, testid: 'cue-action-jump' },
      { value: 'pause', label: 'Pause', icon: Pause, testid: 'cue-action-pause' }, { value: 'stop', label: 'Stop', icon: Square, testid: 'cue-action-stop' }]" />
    <template v-if="cue.action === 'jump'">
      <span class="text-sm text-fg-muted">Move to Time <span class="tabular">({{ fmtTime(cue.jumpTo ?? 0, true) }})</span></span>
      <NumberField unit="s" :min="0" :step="0.04" :model-value="cue.jumpTo ?? 0" @update:model-value="(v) => set('Cue target', (q) => { q.jumpTo = roundFrame(Math.max(0, v)) }, 'jump')" />
    </template>
    <span v-if="cue.action === 'stop'" class="text-sm text-fg-muted">Playback stops and returns to the start.</span>
    <div class="mt-2"><Button @click="seek(tl.id, cue.time)"><Play :size="12" />Go to cue</Button></div>
  </div>
  <EmptyState v-else title="Cue not found" />
</template>
