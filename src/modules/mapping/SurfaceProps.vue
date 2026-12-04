<script setup lang="ts">
// Shared Details section of a Region / Region Group: content (feed), scaling and 3D placement.
import { computed } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import type { Region, RegionGroup, Scaling, Transform } from '@/core/model'
import { identity } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import Select from '@/ui/Select.vue'
import Segment from '@/ui/Segment.vue'
import NumberField from '@/ui/NumberField.vue'
import Button from '@/ui/Button.vue'
import { feedText } from './graph'
import { feed } from './index'

const p = defineProps<{ target: { kind: 'region' | 'group'; id: string } }>()
const pj = useProject()
const ent = computed<Region | RegionGroup | undefined>(() => (p.target.kind === 'region' ? byId(pj.doc.regions, p.target.id) : byId(pj.doc.groups, p.target.id)))
const edit = (label: string, fn: (e: Region | RegionGroup) => void, coalesce?: string) =>
  pj.commit(`${label} ${ent.value?.name}`, (d) => { const e = p.target.kind === 'region' ? byId(d.regions, p.target.id) : byId(d.groups, p.target.id); if (e) fn(e) }, coalesce ? { coalesce } : {})

const options = computed(() => [
  { value: '__none', label: 'None' },
  ...pj.doc.assets.filter((a) => a.kind !== 'audio').map((a) => ({ value: `asset:${a.id}`, label: a.name, group: 'Media' })),
  ...pj.doc.playlists.map((x) => ({ value: `playlist:${x.id}`, label: x.name, group: 'Playlists' })),
  ...pj.doc.timelines.map((x) => ({ value: `timeline:${x.id}`, label: x.name, group: 'Timelines' })),
])
const feedSel = computed({
  get: () => (ent.value?.feed ? `${ent.value.feed.kind}:${ent.value.feed.id}` : '__none'),
  set: (v: string) => { const [kind, id] = v.split(':'); feed(p.target, v === '__none' ? null : { kind: kind as 'asset', id }) },
})
const routed = computed(() => (!ent.value?.feed ? feedText(pj.doc, p.target) : ''))
const scaling = computed({ get: () => ent.value?.scaling ?? 'fit', set: (v: Scaling) => edit('Scaling of', (e) => (e.scaling = v)) })
const SCALING: { value: Scaling; label: string }[] = [{ value: 'fit', label: 'Fit' }, { value: 'fill', label: 'Fill' }, { value: 'stretch', label: 'Stretch' }, { value: 'original', label: 'Original' }]

const deg = (r: number) => Math.round((r * 180) / Math.PI * 10) / 10
const AX = ['x', 'y', 'z'] as const
function setPose(k: keyof Transform, a: 'x' | 'y' | 'z', v: number) {
  edit(k === 'pos' ? 'Move' : k === 'rot' ? 'Rotate' : 'Scale', (e) => (e.pose[k][a] = k === 'rot' ? (v * Math.PI) / 180 : k === 'scale' ? v / 100 : v), `pose-${p.target.id}-${k}`)
}
</script>

<template>
  <template v-if="ent">
    <SectionTitle title="Content" />
    <PropertyRow label="Feed"><Select v-model="feedSel" :options="options" :testid="`${target.kind}-feed`" /></PropertyRow>
    <div v-if="routed" class="ml-[104px] text-sm text-fg-muted">Currently {{ routed.startsWith('via') ? `shows the content of the group (${routed.slice(4)})` : `fed by ${routed}` }}. Choosing a feed here replaces it.</div>
    <PropertyRow label="Scaling"><Segment v-model="scaling" :options="SCALING" stretch /></PropertyRow>

    <SectionTitle title="Transform" />
    <PropertyRow label="Position">
      <div class="flex gap-1"><NumberField v-for="a in AX" :key="a" :model-value="ent.pose.pos[a]" :label="a.toUpperCase()" unit="m" :step="0.01" @commit="(v) => setPose('pos', a, v)" /></div>
    </PropertyRow>
    <PropertyRow label="Rotation">
      <div class="flex gap-1"><NumberField v-for="a in AX" :key="a" :model-value="deg(ent.pose.rot[a])" :label="a.toUpperCase()" unit="°" :precision="1" @commit="(v) => setPose('rot', a, v)" /></div>
    </PropertyRow>
    <PropertyRow label="Scale">
      <div class="flex gap-1"><NumberField v-for="a in AX" :key="a" :model-value="Math.round(ent.pose.scale[a] * 100)" :label="a.toUpperCase()" unit="%" :precision="0" @commit="(v) => setPose('scale', a, v)" /></div>
    </PropertyRow>
    <div><Button @click="edit('Reset transform of', (e) => (e.pose = { ...identity(), pos: { ...e.pose.pos } }))"><RotateCcw :size="12" />Reset Transform</Button></div>
  </template>
</template>
