<script setup lang="ts">
// Details › Layer: name, colour, routing target, opacity / volume, visibility and lock.
import { computed } from 'vue'
import type { Layer } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import TypeTag from '@/ui/TypeTag.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import TextField from '@/ui/TextField.vue'
import SliderField from '@/ui/SliderField.vue'
import Select from '@/ui/Select.vue'
import Toggle from '@/ui/Toggle.vue'
import EmptyState from '@/ui/EmptyState.vue'
import { timelineOfLayer } from './state'
import { setTarget } from './index'

const COLORS = ['#548AFF', '#A178FF', '#2EC4A6', '#FFE054', '#FF6FB0', '#F0524F', '#4ADE80', '#AEAEAE']
const p = defineProps<{ entityId?: string }>()
const pj = useProject()
const tl = computed(() => (p.entityId ? timelineOfLayer(pj.doc, p.entityId) : undefined))
const layer = computed(() => byId(tl.value?.layers ?? [], p.entityId))
function set<K extends keyof Layer>(key: K, v: Layer[K], label: string, coalesce = false) {
  const tid = tl.value?.id
  pj.commit(`${label} – ${layer.value?.name}`, (d) => { const l = byId(byId(d.timelines, tid)?.layers ?? [], p.entityId); if (l) l[key] = v }, coalesce ? { coalesce: `layer-${key}-${p.entityId}` } : {})
}
const options = computed(() => [
  { value: 'none', label: 'No target' },
  ...pj.doc.groups.map((g) => ({ value: `group:${g.id}`, label: g.name, group: 'Region Groups' })),
  ...pj.doc.regions.map((r) => ({ value: `region:${r.id}`, label: `${r.name} · ${r.width}×${r.height}`, group: 'Regions' })),
])
const target = computed({
  get: () => (layer.value?.target ? `${layer.value.target.kind}:${layer.value.target.id}` : 'none'),
  set: (v: string) => { const [kind, id] = v.split(':') as ['region' | 'group', string]; if (tl.value && layer.value) setTarget(tl.value.id, layer.value.id, v === 'none' ? null : { kind, id }) },
})
const visible = computed({ get: () => !!layer.value?.visible, set: (v: boolean) => set('visible', v, v ? 'Show layer' : 'Hide layer') })
const locked = computed({ get: () => !!layer.value?.locked, set: (v: boolean) => set('locked', v, v ? 'Lock layer' : 'Unlock layer') })
</script>

<template>
  <div v-if="layer && tl" class="flex flex-col gap-1.5 px-2 pb-4 pt-2" data-testid="details-layer">
    <div><TypeTag kind="layer" /></div>
    <TextField :model-value="layer.name" @commit="(v) => set('name', v.trim() || layer!.name, 'Rename layer')" />
    <PropertyRow label="Timeline" :value="tl.name" />
    <PropertyRow label="Clips" :value="tl.clips.filter((c) => c.layerId === layer!.id).length" />
    <PropertyRow label="Colour">
      <div class="flex gap-1.5">
        <button v-for="c in COLORS" :key="c" :title="c" :class="['size-4 rounded-xs', layer.color.toLowerCase() === c.toLowerCase() && 'outline outline-1 outline-offset-1 outline-white']" :style="{ background: c }" @click="set('color', c, 'Layer colour')" />
      </div>
    </PropertyRow>
    <SectionTitle title="Output" />
    <div class="flex items-center gap-2"><span class="w-24 shrink-0 text-sm text-fg-muted">Target</span><Select v-model="target" :options="options" testid="details-layer-target" /></div>
    <span class="text-sm text-fg-muted">A region shows one source: routing this layer there replaces any direct feed.</span>
    <SectionTitle title="Mix" />
    <SliderField label="Opacity" :model-value="layer.opacity" @update:model-value="(v) => set('opacity', v, 'Layer opacity', true)" />
    <SliderField label="Volume" :model-value="layer.volume" @update:model-value="(v) => set('volume', v, 'Layer volume', true)" />
    <div class="flex items-center gap-2"><span class="w-20 shrink-0 text-sm text-fg-muted">Visible</span><Toggle v-model="visible" label="Visible" /></div>
    <div class="flex items-center gap-2"><span class="w-20 shrink-0 text-sm text-fg-muted">Locked</span><Toggle v-model="locked" label="Locked" /></div>
  </div>
  <EmptyState v-else title="Layer not found" />
</template>
