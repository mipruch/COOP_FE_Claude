<script setup lang="ts">
// PC details (Figma 78:1366): status & why, actions, network/system info, live metrics,
// outputs → mapped regions (resolution editable), and the files this PC holds (UC9, UC10, UF5).
import { computed, onMounted, ref } from 'vue'
import { ArrowRight, FileText, Power, RotateCw, ScanEye, Server, Sparkles, TriangleAlert } from 'lucide-vue-next'
import { byId } from '@/core/resolve'
import { getCommand, runCommand } from '@/core/commands'
import { renameEntity } from '@/core/entities'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { reveal } from '@/shell/dock'
import StatusBadge from '@/ui/StatusBadge.vue'
import TypeTag from '@/ui/TypeTag.vue'
import Button from '@/ui/Button.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import NumberField from '@/ui/NumberField.vue'
import Select from '@/ui/Select.vue'
import MetricChart from '@/ui/MetricChart.vue'
import ProgressBar from '@/ui/ProgressBar.vue'
import SyncBadge from '@/ui/SyncBadge.vue'
import EmptyState from '@/ui/EmptyState.vue'
import LiveThumb from '@/modules/mapping/LiveThumb.vue'
import { thumbSize } from '@/modules/mapping/graph'
import type { PCOutput } from '@/core/model'
import { ago, clockTime, extra, now } from './simulator'

const props = defineProps<{ entityId?: string }>()
const pj = useProject()
const rt = useRuntime()
const pc = computed(() => byId(pj.doc.pcs, props.entityId))
const r = computed(() => (props.entityId ? rt.pcs[props.entityId] : undefined))
const status = computed(() => r.value?.status ?? 'offline')
const down = computed(() => status.value === 'offline' || status.value === 'booting')
const ref_ = computed(() => ({ kind: 'pc' as const, id: props.entityId! }))
const folder = computed(() => byId(pj.doc.folders, pc.value?.folderId))
const enc = computed(() => extra[props.entityId ?? '']?.enc ?? [])

const outputs = computed(() => (pc.value?.outputs ?? []).map((o) => {
  const maps = pj.doc.mappings.filter((m) => m.outputId === o.id)
  return { o, maps, regions: maps.map((m) => byId(pj.doc.regions, m.regionId)?.name).filter(Boolean).join(', ') }
}))
const files = computed(() => Object.entries(rt.distribution).flatMap(([aid, per]) => {
  const e = per[props.entityId ?? '']
  const a = byId(pj.doc.assets, aid)
  return e && a ? [{ a, e }] : []
}).sort((x, y) => Number(x.e.state === 'synced') - Number(y.e.state === 'synced')))
const lastSeen = computed(() => (down.value ? ago(r.value?.lastSeen ?? 0, now.value) : `Online · ${ago(r.value?.lastSeen ?? now.value, now.value)}`))

function why() {
  const q = `Why is ${pc.value?.name} offline?`
  if (getCommand('assistant.ask')) runCommand('assistant.ask', null, { q })
  else runCommand('assistant.toggle')
}
const showOutput = (outputId: string) => reveal({ kind: 'output', id: outputId, parentId: props.entityId }, { panel: 'mapping', workspace: 'mapping' })
const rename = (v: string) => pj.commit(`Rename ${pc.value?.name}`, (d) => renameEntity(d, ref_.value, v))

// output resolution: one undo step per change; Mapping labels, warnings and Region Selection follow the doc
const PRESETS = [[1920, 1080], [3840, 2160], [2560, 1440], [1280, 720], [1920, 1200]].map(([w, h]) => ({ value: `${w}x${h}`, label: `${w}×${h}` }))
function setOutput(o: PCOutput, patch: Partial<Pick<PCOutput, 'width' | 'height' | 'hz'>>) {
  const v = { ...o, ...patch }
  pj.commit(`Set ${pc.value?.name} ${o.name} to ${v.width}×${v.height} @ ${v.hz} Hz`, (d) => {
    const out = byId(d.pcs, props.entityId)?.outputs.find((x) => x.id === o.id)
    if (out) Object.assign(out, patch)
  })
}
const setPreset = (o: PCOutput, v: string) => { const [width, height] = v.split('x').map(Number); setOutput(o, { width, height }) }

// the shell's PC Details pane already carries data-testid="pc-details"; avoid a duplicate when nested in it
const root = ref<HTMLElement>()
const nested = ref(false)
onMounted(() => (nested.value = !!root.value?.parentElement?.closest('[data-testid="pc-details"]')))
</script>

<template>
  <EmptyState v-if="!pc || !r" title="PC not found" />
  <div v-else ref="root" class="flex flex-col gap-1 p-2 pb-6" :data-testid="nested ? undefined : 'pc-details'">
    <div><TypeTag kind="pc" /></div>
    <div class="mt-1 flex items-center gap-2.5">
      <div class="relative flex size-10 shrink-0 items-center justify-center rounded-md border border-muted bg-surface">
        <Server :size="18" class="text-fg-muted" />
        <span :class="['absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-bg', { online: 'bg-success', warning: 'bg-warning', offline: 'bg-danger', booting: 'bg-accent' }[status]]" />
      </div>
      <div class="min-w-0">
        <div class="truncate text-lg font-strong">{{ pc.name }}</div>
        <div class="mt-1 flex items-center gap-1.5 text-sm text-fg-muted"><StatusBadge :status="status" data-testid="pc-details-status" />{{ folder?.name ?? 'COOP Node' }}</div>
      </div>
    </div>
    <div class="mt-2 flex flex-wrap gap-1.5">
      <Button data-testid="pc-identify" title="Show this PC's number on its screens" @click="runCommand('pc.identify', ref_)"><ScanEye :size="12" />Identify</Button>
      <Button data-testid="pc-restart" :disabled="status === 'booting'" :title="status === 'offline' ? 'Wake the PC and start the show again' : 'Restart the PC (outputs go black for ~8 s)'"
        @click="runCommand(status === 'offline' && r.reason !== 'Restarting' ? 'pc.wake' : 'pc.restart', ref_)">
        <component :is="status === 'offline' ? Power : RotateCw" :size="12" :class="status === 'booting' && 'animate-spin'" />{{ status === 'booting' ? 'Restarting…' : status === 'offline' ? 'Wake / Restart' : 'Restart' }}
      </Button>
      <Button data-testid="pc-logs" @click="runCommand('pc.showLogs', ref_)"><FileText :size="12" />Logs</Button>
    </div>

    <div v-if="down" :class="['mt-2 rounded-sm border p-2 text-md', status === 'booting' ? 'border-accent-border bg-accent-subtle' : 'border-danger/40 bg-danger-subtle']" data-testid="pc-offline-banner">
      <div :class="['font-strong', status === 'booting' ? 'text-accent' : 'text-danger']">{{ status === 'booting' ? 'Starting up…' : `Offline since ${clockTime(r.lastSeen)} · Last seen ${ago(r.lastSeen, now)}` }}</div>
      <div v-if="r.reason" class="mt-0.5 text-fg-muted">{{ r.reason }}</div>
      <div v-if="outputs.some((x) => x.maps.length)" class="mt-0.5 text-fg-muted">Not showing: {{ outputs.map((x) => x.regions).filter(Boolean).join(', ') }}</div>
      <button v-if="status === 'offline'" class="mt-1 inline-flex items-center gap-1 text-sm font-strong text-accent hover:underline" data-testid="pc-why" @click="why"><Sparkles :size="11" />Why?</button>
    </div>
    <div v-else-if="status === 'warning'" class="mt-2 flex gap-2 rounded-sm border border-warning/40 bg-warning-subtle p-2 text-md">
      <TriangleAlert :size="14" class="mt-px shrink-0 text-warning" />
      <div><div class="font-strong text-warning">{{ r.reason ?? 'Needs attention' }}</div><div class="text-fg-muted">GPU {{ r.metrics.temp }} °C · {{ extra[pc.id]?.fps ?? 60 }} fps</div></div>
    </div>

    <SectionTitle title="General" />
    <PropertyRow label="Name"><TextField :model-value="pc.name" @commit="rename" /></PropertyRow>
    <PropertyRow label="IP"><span class="tabular">{{ pc.ip }}</span></PropertyRow>
    <PropertyRow label="Last seen" :value="lastSeen" />
    <PropertyRow label="MAC Address"><span class="tabular">{{ pc.mac }}</span></PropertyRow>
    <PropertyRow label="OS" :value="pc.os" />
    <PropertyRow label="Version" :value="pc.version" />

    <SectionTitle title="GPU 0" />
    <PropertyRow label="Model" :value="pc.gpu.model" />
    <PropertyRow label="Driver" :value="pc.gpu.driver" />
    <div class="mt-1 grid grid-cols-2 gap-1.5">
      <div class="rounded-sm bg-surface p-2"><div class="text-sm text-fg-muted">Usage</div><div class="my-1 text-lg font-strong tabular">{{ r.metrics.gpu }} %</div><ProgressBar :value="r.metrics.gpu / 100" /></div>
      <div class="rounded-sm bg-surface p-2"><div class="text-sm text-fg-muted">Memory</div><div class="my-1 text-lg font-strong tabular">{{ r.metrics.memGiB }} / {{ pc.gpu.memoryGiB }} GiB</div><ProgressBar :value="r.metrics.memGiB / pc.gpu.memoryGiB" /></div>
      <div class="rounded-sm bg-surface p-2"><div class="text-sm text-fg-muted">Temperature</div><div :class="['my-1 text-lg font-strong tabular', r.metrics.temp >= 80 && 'text-warning']">{{ r.metrics.temp }} °C</div><ProgressBar :value="r.metrics.temp / 125" :tone="r.metrics.temp >= 80 ? 'warning' : 'accent'" /></div>
      <div class="rounded-sm bg-surface p-2"><div class="text-sm text-fg-muted">Video Enc / Dec</div><div class="my-1 text-lg font-strong tabular">{{ r.metrics.enc }} % / {{ r.metrics.dec }} %</div><ProgressBar :value="r.metrics.enc / 100" /></div>
    </div>
    <div class="mt-2 flex flex-col gap-2">
      <MetricChart :data="r.history.gpu" :max="100" title="Usage" max-label="100 %" color="var(--color-accent)" fill="var(--color-chart-usage)" />
      <MetricChart :data="r.history.mem" :max="pc.gpu.memoryGiB" title="Memory" :max-label="`${pc.gpu.memoryGiB} GiB`" color="var(--color-node-group)" fill="var(--color-chart-memory)" />
      <MetricChart :data="r.history.temp" :max="125" title="Temperature" max-label="125 °C" color="var(--color-warning)" fill="var(--color-chart-temp)" />
      <MetricChart :data="enc" :max="100" title="Video encoder" max-label="100 %" color="var(--color-success)" fill="var(--color-success-subtle)" />
    </div>

    <SectionTitle title="Outputs" />
    <div v-for="x in outputs" :key="x.o.id" class="flex cursor-pointer flex-col gap-1.5 rounded-sm bg-surface p-1.5 hover:bg-muted" :data-testid="`pc-output-${x.o.id}`"
      :title="`Show ${x.o.name} in Mapping`" @click="showOutput(x.o.id)">
      <div class="flex items-center gap-2">
        <div class="flex h-9 w-12 shrink-0 items-center justify-center">
          <LiveThumb :layers="x.maps.map((m) => ({ regionId: m.regionId, rect: m.crop }))" :offline="down" v-bind="thumbSize(x.o.width, x.o.height, 48, 36)" :label="false" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="text-md font-strong">{{ x.o.name }}</div>
          <div class="text-sm text-fg-muted tabular">{{ x.o.width }}×{{ x.o.height }} @ {{ x.o.hz }} Hz{{ x.o.warped ? ' · Warped' : '' }}</div>
        </div>
        <span :class="['flex min-w-0 items-center gap-1 text-sm', x.regions ? 'text-fg' : 'text-fg-muted']"><ArrowRight :size="10" class="shrink-0" /><span class="truncate">{{ x.regions || 'Not mapped' }}</span></span>
      </div>
      <div class="flex items-center gap-1" @click.stop>
        <NumberField :model-value="x.o.width" label="W" unit="px" :precision="0" :min="16" :max="16384" :data-testid="`pc-output-w-${x.o.id}`" @commit="(v) => setOutput(x.o, { width: v })" />
        <NumberField :model-value="x.o.height" label="H" unit="px" :precision="0" :min="16" :max="16384" :data-testid="`pc-output-h-${x.o.id}`" @commit="(v) => setOutput(x.o, { height: v })" />
        <NumberField :model-value="x.o.hz" label="" unit="Hz" :precision="0" :min="1" :max="480" :data-testid="`pc-output-hz-${x.o.id}`" @commit="(v) => setOutput(x.o, { hz: v })" />
        <div class="w-24 shrink-0">
          <Select :model-value="PRESETS.find((q) => q.value === `${x.o.width}x${x.o.height}`)?.value ?? ''" :options="PRESETS" placeholder="Preset" :testid="`pc-output-preset-${x.o.id}`"
            @update:model-value="(v) => setPreset(x.o, v)" />
        </div>
      </div>
    </div>

    <SectionTitle :title="`Files on this PC (${files.length})`" />
    <div v-if="!files.length" class="text-sm text-fg-muted">No media distributed to this PC.</div>
    <div v-for="f in files" :key="f.a.id" class="flex h-6 items-center gap-2 text-md">
      <span class="min-w-0 flex-1 truncate">{{ f.a.name }}</span>
      <SyncBadge :state="f.e.state" :progress="f.e.progress" :label="f.e.state === 'missing' ? 'Missing' : f.e.pendingWhenOnline ? 'When online' : undefined" />
    </div>
  </div>
</template>
