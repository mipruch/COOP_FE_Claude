<script setup lang="ts">
// Details › Timeline (Figma 78:1368): transport, times, duration, frame rate, loop, layers, cues, show timeline.
import { computed } from 'vue'
import { Film, Pause, Play, Radio, Repeat, SkipBack } from 'lucide-vue-next'
import { byId, fmtTC, timelineLength } from '@/core/resolve'
import { targetName } from '@/core/entities'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import TypeTag from '@/ui/TypeTag.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import TimecodeField from '@/ui/TimecodeField.vue'
import Select from '@/ui/Select.vue'
import Toggle from '@/ui/Toggle.vue'
import IconButton from '@/ui/IconButton.vue'
import Button from '@/ui/Button.vue'
import Pill from '@/ui/Pill.vue'
import ListRow from '@/ui/ListRow.vue'
import EmptyState from '@/ui/EmptyState.vue'
import { cueAfter, fpsOf } from './ops'
import { playKey } from './state'
import { openTimelineById, seek } from './index'

const p = defineProps<{ entityId?: string }>()
const pj = useProject()
const rt = useRuntime()
const tl = computed(() => byId(pj.doc.timelines, p.entityId))
const st = computed(() => rt.playState(playKey(p.entityId ?? '')))
const next = computed(() => (tl.value ? cueAfter(tl.value, st.value.time) : undefined))
function set(label: string, fn: (t: NonNullable<typeof tl.value>) => void, coalesce?: string) {
  pj.commit(label, (d) => { const t = byId(d.timelines, p.entityId); if (t) fn(t) }, coalesce ? { coalesce } : {})
}
const fps = computed(() => fpsOf(tl.value))
const FPS_OPTIONS = [24, 25, 30, 50, 60].map((n) => ({ value: String(n), label: `${n} fps` }))
const fpsModel = computed({ get: () => String(fps.value), set: (v: string) => set(`Frame rate ${v} fps`, (t) => { t.fps = Number(v) }) })
const loop = computed({ get: () => !!tl.value?.loop, set: (v: boolean) => set(v ? 'Loop timeline' : 'Play timeline once', (t) => { t.loop = v }) })
</script>

<template>
  <div v-if="tl" class="flex flex-col gap-1.5 px-2 pb-4 pt-2" data-testid="details-timeline">
    <div class="flex items-center gap-2"><TypeTag kind="timeline" /><Pill v-if="rt.showTimelineId === tl.id" tone="danger" dot>Show timeline</Pill></div>
    <TextField :model-value="tl.name" @commit="(v) => set('Rename timeline', (t) => { t.name = v.trim() || t.name })" />
    <div class="flex items-center gap-0.5">
      <IconButton :title="st.playing ? 'Pause' : 'Play'" :active="st.playing" @click="st.rate = 1; st.playing = !st.playing"><component :is="st.playing ? Pause : Play" :size="14" class="text-accent" /></IconButton>
      <IconButton title="Go to start" @click="seek(tl.id, 0)"><SkipBack :size="14" /></IconButton>
      <IconButton :title="tl.loop ? 'Looping' : 'Plays once'" :active="tl.loop" @click="loop = !loop"><Repeat :size="14" /></IconButton>
    </div>
    <div class="flex gap-6">
      <div class="flex flex-col gap-0.5"><span class="text-sm text-fg-muted">Current time</span><span class="text-lg tabular">{{ fmtTC(st.time, fps) }}</span></div>
      <div class="flex flex-col gap-0.5"><span class="text-sm text-fg-muted">Next Cue Time In</span><span class="text-lg tabular">{{ next ? fmtTC(next.time - st.time, fps) : '—' }}</span></div>
    </div>
    <PropertyRow label="Total Duration"><span class="tabular">{{ fmtTC(timelineLength(tl), fps) }}</span></PropertyRow>
    <div class="flex items-center gap-2"><span class="w-24 shrink-0 text-sm text-fg-muted">Minimum length</span>
      <TimecodeField testid="timeline-duration" :fps="fps" :min="1" :model-value="tl.duration" @update:model-value="(v) => set('Timeline length', (t) => { t.duration = v }, `tl-dur-${entityId}`)" />
    </div>
    <div class="flex items-center gap-2"><span class="w-24 shrink-0 text-sm text-fg-muted">Frame rate</span>
      <Select v-model="fpsModel" :options="FPS_OPTIONS" testid="timeline-fps" />
    </div>
    <div class="flex items-center gap-2"><span class="w-24 shrink-0 text-sm text-fg-muted">Loop</span><Toggle v-model="loop" label="Loop" /></div>
    <div class="mt-1 flex gap-1.5">
      <Button @click="openTimelineById(tl.id)"><Film :size="12" />Open in Timeline</Button>
      <Button v-if="rt.showTimelineId !== tl.id" data-testid="timeline-set-show" @click="runCommand('timeline.setShow', { kind: 'timeline', id: tl.id })"><Radio :size="12" />Set as show timeline</Button>
    </div>

    <SectionTitle :title="`Layers · ${tl.layers.length}`" />
    <ListRow v-for="(l, i) in tl.layers" :key="l.id" :height="28" :stripe="l.color" @click="rt.select({ kind: 'layer', id: l.id })">
      <span class="w-4 pl-1 text-sm text-fg-muted">{{ i + 1 }}</span>
      <span class="flex-1 truncate">{{ l.name }}</span>
      <span class="truncate text-sm text-fg-muted">{{ targetName(pj.doc, l.target) }}</span>
    </ListRow>
    <SectionTitle :title="`Cues · ${tl.cues.length}`" />
    <ListRow v-for="q in [...tl.cues].sort((a, b) => a.time - b.time)" :key="q.id" :height="28" :stripe="q.color ?? 'var(--color-warning)'" @click="rt.select({ kind: 'cue', id: q.id }); seek(tl.id, q.time)">
      <span class="w-20 pl-1 text-sm tabular text-fg-muted">{{ fmtTC(q.time, fps) }}</span>
      <span class="flex-1 truncate">{{ q.name }}</span>
    </ListRow>
    <span v-if="!tl.cues.length" class="text-sm text-fg-muted">No cues yet — press M in the timeline to add one at the playhead.</span>
  </div>
  <EmptyState v-else title="Timeline not found" />
</template>
