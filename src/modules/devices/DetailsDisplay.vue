<script setup lang="ts">
// Display details (no Figma frame – extrapolated from Details PC/Region): kind, resolution,
// which PC output drives it (re-wire), room, placement, Identify.
import { computed } from 'vue'
import { ScanEye } from 'lucide-vue-next'
import type { Display, DisplayKind } from '@/core/model'
import { byId } from '@/core/resolve'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import TypeTag from '@/ui/TypeTag.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import NumberField from '@/ui/NumberField.vue'
import Segment from '@/ui/Segment.vue'
import Select from '@/ui/Select.vue'
import Button from '@/ui/Button.vue'
import StatusBadge from '@/ui/StatusBadge.vue'
import Pill from '@/ui/Pill.vue'
import EmptyState from '@/ui/EmptyState.vue'

const props = defineProps<{ entityId?: string }>()
const pj = useProject()
const rt = useRuntime()
const d = computed(() => byId(pj.doc.displays, props.entityId))
const pc = computed(() => byId(pj.doc.pcs, d.value?.pcId))
const edit = (label: string, fn: (x: Display) => void, coalesce?: string) =>
  pj.commit(`${label} ${d.value?.name}`, (doc) => { const x = byId(doc.displays, props.entityId); if (x) fn(x) }, coalesce ? { coalesce } : {})

const kinds: { value: DisplayKind; label: string }[] = [{ value: 'projector', label: 'Projector' }, { value: 'tv', label: 'Screen' }, { value: 'led', label: 'LED wall' }]
const kind = computed({ get: () => d.value?.kind ?? 'tv', set: (v: DisplayKind) => edit('Change kind of', (x) => (x.kind = v)) })
const pcSel = computed({
  get: () => d.value?.pcId ?? '__none',
  set: (v: string) => edit('Connect', (x) => { x.pcId = v === '__none' ? null : v; x.outputId = byId(pj.doc.pcs, x.pcId)?.outputs[0]?.id ?? null }),
})
const outSel = computed({ get: () => d.value?.outputId ?? '', set: (v: string) => edit('Connect', (x) => (x.outputId = v)) })
const room = computed({ get: () => d.value?.folderId ?? '__none', set: (v: string) => edit('Move', (x) => (x.folderId = v === '__none' ? null : v)) })
const pcOptions = computed(() => [{ value: '__none', label: 'Not connected' }, ...pj.doc.pcs.map((p) => ({ value: p.id, label: `${p.name} (${p.ip})` }))])
const outOptions = computed(() => (pc.value?.outputs ?? []).map((o) => ({ value: o.id, label: `${o.name} · ${o.width}×${o.height}` })))
const roomOptions = computed(() => [{ value: '__none', label: 'No room' }, ...pj.doc.folders.filter((f) => f.scope === 'displays').map((f) => ({ value: f.id, label: f.name }))])
const regions = computed(() => pj.doc.mappings.filter((m) => m.outputId === d.value?.outputId && m.pcId === d.value?.pcId).map((m) => byId(pj.doc.regions, m.regionId)?.name).filter(Boolean).join(', '))
const deg = (r: number) => Math.round((r * 180) / Math.PI)
</script>

<template>
  <EmptyState v-if="!d" title="Display not found" />
  <div v-else class="flex flex-col gap-1 p-2 pb-6" data-testid="display-details">
    <div><TypeTag kind="display" /></div>
    <div class="mt-1 text-lg font-strong">{{ d.name }}</div>
    <div class="flex items-center gap-1.5">
      <StatusBadge v-if="d.pcId" :status="rt.pcs[d.pcId]?.status ?? 'offline'" />
      <Pill v-else>Not connected</Pill>
      <span class="text-sm text-fg-muted">{{ regions ? `Shows ${regions}` : 'No region mapped to its output' }}</span>
    </div>
    <div class="mt-1"><Button :disabled="!d.pcId" data-testid="display-identify" @click="runCommand('display.identify', { kind: 'display', id: d.id })"><ScanEye :size="12" />Identify</Button></div>

    <SectionTitle title="General" />
    <PropertyRow label="Name"><TextField :model-value="d.name" @commit="(v) => edit('Rename', (x) => (x.name = v.trim() || x.name))" /></PropertyRow>
    <PropertyRow label="Kind"><Segment v-model="kind" :options="kinds" /></PropertyRow>
    <PropertyRow label="Resolution">
      <div class="flex gap-1.5">
        <NumberField :model-value="d.width" label="W" unit="px" :precision="0" :min="1" @commit="(v) => edit('Resize', (x) => (x.width = v))" />
        <NumberField :model-value="d.height" label="H" unit="px" :precision="0" :min="1" @commit="(v) => edit('Resize', (x) => (x.height = v))" />
      </div>
    </PropertyRow>
    <PropertyRow label="Room"><Select v-model="room" :options="roomOptions" /></PropertyRow>

    <SectionTitle title="Signal" />
    <PropertyRow label="PC"><Select v-model="pcSel" :options="pcOptions" testid="display-pc" /></PropertyRow>
    <PropertyRow label="Output"><Select v-model="outSel" :options="outOptions" placeholder="Choose output" testid="display-output" /></PropertyRow>

    <SectionTitle title="Placement" />
    <PropertyRow label="Position">
      <div class="flex gap-1">
        <NumberField v-for="a in (['x', 'y', 'z'] as const)" :key="a" :model-value="d.pose.pos[a]" :label="a.toUpperCase()" unit="m" :step="0.01" @commit="(v) => edit('Move', (x) => (x.pose.pos[a] = v), `dpos-${entityId}`)" />
      </div>
    </PropertyRow>
    <PropertyRow label="Rotation">
      <div class="flex gap-1">
        <NumberField v-for="a in (['x', 'y', 'z'] as const)" :key="a" :model-value="deg(d.pose.rot[a])" :label="a.toUpperCase()" unit="°" :precision="0" @commit="(v) => edit('Rotate', (x) => (x.pose.rot[a] = (v * Math.PI) / 180), `drot-${entityId}`)" />
      </div>
    </PropertyRow>
  </div>
</template>
