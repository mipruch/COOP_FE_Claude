<script setup lang="ts">
// Region details (Figma 78:1364): name, pixel size, group, content, scaling, placement,
// mapped outputs with their crop, and signal warnings.
import { computed } from 'vue'
import { Crosshair, Crop, Network, TriangleAlert, Unlink } from 'lucide-vue-next'
import type { Region } from '@/core/model'
import { byId, resolveSignal } from '@/core/resolve'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import TypeTag from '@/ui/TypeTag.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import NumberField from '@/ui/NumberField.vue'
import Select from '@/ui/Select.vue'
import Button from '@/ui/Button.vue'
import IconButton from '@/ui/IconButton.vue'
import Pill from '@/ui/Pill.vue'
import EmptyState from '@/ui/EmptyState.vue'
import SurfaceProps from './SurfaceProps.vue'
import { mismatchOf } from './graph'
import { addToGroup, disconnect, removeFromGroup } from './index'

const props = defineProps<{ entityId?: string }>()
const pj = useProject()
const rt = useRuntime()
const r = computed(() => byId(pj.doc.regions, props.entityId))
const ref_ = computed(() => ({ kind: 'region' as const, id: props.entityId! }))
const edit = (label: string, fn: (x: Region) => void) => pj.commit(`${label} ${r.value?.name}`, (d) => { const x = byId(d.regions, props.entityId); if (x) fn(x) })
const sig = computed(() => resolveSignal(pj.doc, rt.pcStatus).regions[props.entityId ?? ''])
const live = computed(() => !!resolveSignal(pj.liveDoc, rt.pcStatus).regions[props.entityId ?? '']?.live)

const groupSel = computed({
  get: () => r.value?.groupId ?? '__none',
  set: (v: string) => (v === '__none' ? removeFromGroup([props.entityId!]) : addToGroup([props.entityId!], v)),
})
const groupOptions = computed(() => [{ value: '__none', label: 'No group' }, ...pj.doc.groups.map((g) => ({ value: g.id, label: g.name }))])
const maps = computed(() => pj.doc.mappings.filter((m) => m.regionId === props.entityId).map((m) => {
  const pc = byId(pj.doc.pcs, m.pcId)
  const o = pc?.outputs.find((x) => x.id === m.outputId)
  const full = m.crop.x === 0 && m.crop.y === 0 && m.crop.w === 1 && m.crop.h === 1
  const crop = !o || full ? 'Full output' : `${Math.round(m.crop.x * o.width)},${Math.round(m.crop.y * o.height)} · ${Math.round(m.crop.w * o.width)}×${Math.round(m.crop.h * o.height)} px`
  return { m, label: `${pc?.name ?? '?'} · ${o?.name ?? '?'}`, crop, mismatch: mismatchOf(pj.doc, m), status: rt.pcStatus(m.pcId) }
}))
</script>

<template>
  <EmptyState v-if="!r" title="Region not found" />
  <div v-else class="flex flex-col gap-1 p-2 pb-6" data-testid="region-details">
    <div class="flex items-center gap-1.5"><TypeTag kind="region" /><Pill v-if="live" tone="danger" dot>LIVE</Pill></div>
    <div class="mt-1 text-lg font-strong">{{ r.name }}</div>

    <div v-if="sig?.warnings.length" class="mt-1 flex flex-col gap-0.5 rounded-sm border border-warning/40 bg-warning-subtle p-2 text-md" data-testid="region-warnings">
      <div v-for="w in sig.warnings" :key="w" class="flex gap-1.5"><TriangleAlert :size="12" class="mt-px shrink-0 text-warning" />{{ w }}</div>
    </div>

    <SectionTitle title="General" />
    <PropertyRow label="Name"><TextField :model-value="r.name" @commit="(v) => edit('Rename', (x) => (x.name = v.trim() || x.name))" /></PropertyRow>
    <PropertyRow label="Size">
      <div class="flex gap-1.5">
        <NumberField :model-value="r.width" label="W" unit="px" :precision="0" :min="1" @commit="(v) => edit('Resize', (x) => (x.width = Math.round(v)))" />
        <NumberField :model-value="r.height" label="H" unit="px" :precision="0" :min="1" @commit="(v) => edit('Resize', (x) => (x.height = Math.round(v)))" />
      </div>
    </PropertyRow>
    <PropertyRow label="Group"><Select v-model="groupSel" :options="groupOptions" testid="region-group" /></PropertyRow>

    <SurfaceProps :target="ref_" />

    <SectionTitle :title="`Mapped outputs (${maps.length})`" />
    <div v-if="!maps.length" class="text-sm text-fg-muted">Not shown on any output yet. In Mapping, drag from a PC output dot to this region.</div>
    <div v-for="x in maps" :key="x.m.id" class="flex items-center gap-2 rounded-sm bg-surface p-1.5 text-md" :data-testid="`region-mapping-${x.m.id}`">
      <span :class="['size-1.5 shrink-0 rounded-full', { online: 'bg-success', warning: 'bg-warning', offline: 'bg-danger', booting: 'bg-accent' }[x.status]]" :title="x.status" />
      <div class="min-w-0 flex-1">
        <div class="truncate font-strong">{{ x.label }}</div>
        <div :class="['truncate text-sm', x.mismatch ? 'text-warning' : 'text-fg-muted']" :title="x.mismatch">{{ x.crop }}{{ x.mismatch ? ' · size differs' : '' }}</div>
      </div>
      <IconButton title="Edit crop" @click="runCommand('mapping.editCrop', { kind: 'mapping', id: x.m.id })"><Crop :size="12" /></IconButton>
      <IconButton title="Disconnect" @click="disconnect([x.m.id])"><Unlink :size="12" /></IconButton>
    </div>
    <div class="mt-2 flex gap-1.5">
      <Button data-testid="region-show-canvas" @click="runCommand('entity.showCanvas', ref_)"><Crosshair :size="12" />Show in Canvas</Button>
      <Button @click="runCommand('entity.showMapping', ref_)"><Network :size="12" />Show in Mapping</Button>
    </div>
  </div>
</template>
