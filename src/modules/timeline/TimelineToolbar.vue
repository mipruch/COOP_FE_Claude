<script setup lang="ts">
// Timeline title row (Figma 78:1361 "Timeline title row"): name / breadcrumbs, transport,
// current time, next cue, + Cue, + Layer, snapping and zoom. Re-renders every frame while
// playing, so it is kept apart from the clip area.
import { computed } from 'vue'
import { ChevronRight, Flag, Magnet, Maximize2, Pause, Play, Repeat, Rows3, SkipBack, StepBack, StepForward } from 'lucide-vue-next'
import type { Timeline } from '@/core/model'
import { byId, fmtTC } from '@/core/resolve'
import { runCommand, shortcutLabel } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import IconButton from '@/ui/IconButton.vue'
import Button from '@/ui/Button.vue'
import InlineName from '@/ui/InlineName.vue'
import SliderField from '@/ui/SliderField.vue'
import { cueAfter, fpsOf } from './ops'
import { MAX_PPS, MIN_PPS, playKey, setZoom, ui } from './state'

const p = defineProps<{ tl: Timeline }>()
const pj = useProject()
const rt = useRuntime()
const st = computed(() => rt.playState(playKey(p.tl.id)))
const nextCue = computed(() => cueAfter(p.tl, st.value.time))
const crumbs = computed(() => rt.openTimeline.slice(0, -1).map((id, i) => ({ i, id, name: byId(pj.doc.timelines, id)?.name ?? 'Missing' })))
const zoom = computed({
  get: () => Math.log((ui.pps || 4) / MIN_PPS) / Math.log(MAX_PPS / MIN_PPS),
  set: (v: number) => setZoom(MIN_PPS * (MAX_PPS / MIN_PPS) ** v),
})
const tip = (t: string, k: string | string[]) => `${t} (${shortcutLabel(k)})`
</script>

<template>
  <div class="flex h-[39px] shrink-0 items-center gap-4 px-4 pt-1">
    <div class="flex min-w-0 max-w-[260px] items-center gap-1 text-lg" data-testid="timeline-breadcrumb">
      <template v-for="c in crumbs" :key="c.i">
        <button class="truncate text-fg-muted hover:text-fg hover:underline" :title="`Step out to ${c.name} (${shortcutLabel('mod+arrowup')})`" @click="rt.openTimeline = rt.openTimeline.slice(0, c.i + 1)">{{ c.name }}</button>
        <ChevronRight :size="12" class="shrink-0 text-fg-muted" />
      </template>
      <span class="flex min-w-0" @click="rt.select({ kind: 'timeline', id: tl.id })"><InlineName :entity="{ kind: 'timeline', id: tl.id }" :name="tl.name" /></span>
    </div>
    <div class="flex items-center gap-0.5">
      <IconButton :title="tip('Go to start', 'home')" @click="runCommand('timeline.toStart')"><SkipBack :size="14" /></IconButton>
      <IconButton :title="tip('Previous cue', 'arrowup')" @click="runCommand('timeline.prevCue')"><StepBack :size="14" /></IconButton>
      <IconButton data-testid="timeline-play" :title="tip(st.playing ? 'Pause' : 'Play', 'space')" :active="st.playing" @click="runCommand('timeline.play')">
        <component :is="st.playing ? Pause : Play" :size="14" class="text-accent" />
      </IconButton>
      <IconButton :title="tip('Next cue', 'arrowdown')" @click="runCommand('timeline.nextCue')"><StepForward :size="14" /></IconButton>
      <IconButton data-testid="timeline-loop" :title="tl.loop ? 'Looping – click to play once' : 'Play once – click to loop'" :active="tl.loop" @click="runCommand('timeline.loop', { kind: 'timeline', id: tl.id })"><Repeat :size="14" /></IconButton>
    </div>
    <div class="flex flex-col gap-0.5">
      <span class="text-sm text-fg-muted">Current time</span>
      <span class="text-lg tabular" data-testid="timeline-timecode">{{ fmtTC(st.time, fpsOf(tl)) }}</span>
    </div>
    <div class="flex flex-col gap-0.5">
      <span class="text-sm text-fg-muted whitespace-nowrap">Next Cue Time In</span>
      <span class="text-lg tabular" :title="nextCue?.name">{{ nextCue ? fmtTC(nextCue.time - st.time, fpsOf(tl)) : '—' }}</span>
    </div>
    <div class="ml-2 flex items-center gap-1.5">
      <Button data-testid="timeline-add-cue" :title="tip('Add a cue at the playhead', 'm')" @click="runCommand('timeline.addCue', { kind: 'timeline', id: tl.id })"><Flag :size="12" />Cue</Button>
      <Button data-testid="timeline-add-layer" title="Add a layer at the bottom" @click="runCommand('timeline.addLayer', { kind: 'timeline', id: tl.id })"><Rows3 :size="12" />Layer</Button>
      <IconButton data-testid="timeline-snap" :title="tip(ui.snap ? 'Snapping on' : 'Snapping off', 'n')" :active="ui.snap" @click="ui.snap = !ui.snap"><Magnet :size="14" /></IconButton>
    </div>
    <div class="ml-auto flex w-[260px] items-center gap-1.5">
      <SliderField v-model="zoom" class="flex-1" label="Zoom" compact :show-value="false" :min="0" :max="1" :step="0.001" />
      <IconButton :title="tip('Fit timeline to window', 'shift+z')" @click="runCommand('timeline.zoomFit')"><Maximize2 :size="13" /></IconButton>
    </div>
  </div>
</template>
