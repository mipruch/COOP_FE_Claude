<script setup lang="ts">
// Region Group details (extrapolated from Figma 78:1364): one logical surface spanning its
// member regions left → right (UC6, UC7). Members can be added, removed and reordered.
import { computed } from 'vue'
import { ArrowLeft, ArrowRight, Crosshair, Network, Ungroup, X } from 'lucide-vue-next'
import type { RegionGroup } from '@/core/model'
import { byId, groupSize, resolveSignal } from '@/core/resolve'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import TypeTag from '@/ui/TypeTag.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import Select from '@/ui/Select.vue'
import Button from '@/ui/Button.vue'
import IconButton from '@/ui/IconButton.vue'
import Pill from '@/ui/Pill.vue'
import EmptyState from '@/ui/EmptyState.vue'
import SurfaceProps from './SurfaceProps.vue'
import LiveThumb from './LiveThumb.vue'
import { groupLayers } from './graph'
import { addToGroup, removeFromGroup, ungroup } from './index'

const props = defineProps<{ entityId?: string }>()
const pj = useProject()
const rt = useRuntime()
const g = computed(() => byId(pj.doc.groups, props.entityId))
const ref_ = computed(() => ({ kind: 'group' as const, id: props.entityId! }))
const size = computed(() => groupSize(pj.doc, props.entityId ?? ''))
const edit = (label: string, fn: (x: RegionGroup) => void) => pj.commit(`${label} ${g.value?.name}`, (d) => { const x = byId(d.groups, props.entityId); if (x) fn(x) })
const members = computed(() => (g.value?.regionIds ?? []).map((id) => byId(pj.doc.regions, id)).filter((r) => !!r))
const signal = computed(() => resolveSignal(pj.liveDoc, rt.pcStatus))
const outputsOf = (rid: string) => signal.value.regions[rid]?.outputs.length ?? 0
const addable = computed(() => pj.doc.regions.filter((r) => r.groupId !== props.entityId).map((r) => ({ value: r.id, label: r.groupId ? `${r.name} (in ${byId(pj.doc.groups, r.groupId)?.name})` : r.name })))
const add = computed({ get: () => '', set: (v: string) => v && addToGroup([v], props.entityId!) })
function move(i: number, dir: -1 | 1) {
  edit('Reorder', (x) => { const j = i + dir; if (j < 0 || j >= x.regionIds.length) return; [x.regionIds[i], x.regionIds[j]] = [x.regionIds[j], x.regionIds[i]] })
}
</script>

<template>
  <EmptyState v-if="!g" title="Group not found" />
  <div v-else class="flex flex-col gap-1 p-2 pb-6" data-testid="group-details">
    <div class="flex items-center gap-1.5"><TypeTag kind="group" /><Pill v-if="members.some((r) => signal.regions[r.id]?.live)" tone="danger" dot>LIVE</Pill></div>
    <div class="mt-1 text-lg font-strong">{{ g.name }}</div>
    <LiveThumb v-if="members.length" class="mt-1" :layers="groupLayers(pj.doc, g.id)" :w="300" :h="Math.max(30, Math.min(110, Math.round(300 * size.height / Math.max(1, size.width))))" />

    <SectionTitle title="General" />
    <PropertyRow label="Name"><TextField :model-value="g.name" @commit="(v) => edit('Rename', (x) => (x.name = v.trim() || x.name))" /></PropertyRow>
    <PropertyRow label="Size"><span class="tabular">{{ size.width }}×{{ size.height }} px</span><span class="ml-1 text-sm text-fg-muted">(sum of members)</span></PropertyRow>

    <SurfaceProps :target="ref_" />

    <SectionTitle :title="`Regions (${members.length}) · left → right`" />
    <div v-for="(r, i) in members" :key="r.id" class="flex items-center gap-1.5 rounded-sm bg-surface p-1.5 text-md" :data-testid="`group-member-${r.id}`">
      <span class="size-2 shrink-0 rounded-xs bg-node-region" />
      <button class="min-w-0 flex-1 truncate text-left hover:underline" @click="rt.select({ kind: 'region', id: r.id })">{{ r.name }}</button>
      <span class="text-sm text-fg-muted tabular">{{ r.width }}×{{ r.height }}</span>
      <span :class="['text-sm', outputsOf(r.id) ? 'text-fg-muted' : 'text-warning']">{{ outputsOf(r.id) ? `${outputsOf(r.id)} out` : 'not mapped' }}</span>
      <IconButton title="Move left" :disabled="i === 0" :size="20" @click="move(i, -1)"><ArrowLeft :size="11" /></IconButton>
      <IconButton title="Move right" :disabled="i === members.length - 1" :size="20" @click="move(i, 1)"><ArrowRight :size="11" /></IconButton>
      <IconButton title="Remove from group" :size="20" :data-testid="`group-remove-${r.id}`" @click="removeFromGroup([r.id])"><X :size="11" /></IconButton>
    </div>
    <PropertyRow label="Add region"><Select v-model="add" :options="addable" placeholder="Add region…" testid="group-add" /></PropertyRow>
    <div class="mt-2 flex flex-wrap gap-1.5">
      <Button @click="runCommand('entity.showCanvas', ref_)"><Crosshair :size="12" />Show in Canvas</Button>
      <Button @click="runCommand('entity.showMapping', ref_)"><Network :size="12" />Show in Mapping</Button>
      <Button @click="ungroup(g.id)"><Ungroup :size="12" />Ungroup</Button>
    </div>
  </div>
</template>
