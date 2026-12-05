<script setup lang="ts">
// Layer header (Figma 78:1361 "Layer 1 – Main Projection"): colour · number · name · eye · lock,
// then the routing target (region / group) and the layer opacity. The name row is the reorder grip.
import { computed } from 'vue'
import { Eye, EyeOff, GripVertical, Lock, LockOpen } from 'lucide-vue-next'
import type { Layer } from '@/core/model'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { byId } from '@/core/resolve'
import { startDrag } from '@/core/dnd'
import EntityMenu from '@/ui/EntityMenu.vue'
import InlineName from '@/ui/InlineName.vue'
import IconButton from '@/ui/IconButton.vue'
import Select from '@/ui/Select.vue'
import SliderField from '@/ui/SliderField.vue'
import { setTarget } from './index'

const p = defineProps<{ layer: Layer; index: number; tlId: string }>()
const pj = useProject()
const rt = useRuntime()
const ref_ = computed(() => ({ kind: 'layer' as const, id: p.layer.id }))
const selected = computed(() => rt.isSelected('layer', p.layer.id))

const options = computed(() => [
  { value: 'none', label: 'No target' },
  ...pj.doc.groups.map((g) => ({ value: `group:${g.id}`, label: g.name, group: 'Region Groups' })),
  ...pj.doc.regions.map((r) => ({ value: `region:${r.id}`, label: r.name, group: 'Regions' })),
])
const target = computed({
  get: () => (p.layer.target ? `${p.layer.target.kind}:${p.layer.target.id}` : 'none'),
  set: (v: string) => {
    const [kind, id] = v.split(':') as ['region' | 'group', string]
    setTarget(p.tlId, p.layer.id, v === 'none' ? null : { kind, id })
  },
})
function set<K extends 'visible' | 'locked' | 'opacity'>(key: K, v: Layer[K], coalesce?: string) {
  pj.commit(`${key === 'opacity' ? 'Opacity' : key === 'visible' ? (v ? 'Show' : 'Hide') : v ? 'Lock' : 'Unlock'} ${p.layer.name}`, (d) => {
    const l = byId(byId(d.timelines, p.tlId)?.layers ?? [], p.layer.id)
    if (l) l[key] = v
  }, coalesce ? { coalesce } : {})
}
</script>

<template>
  <EntityMenu :entity="ref_">
    <div :data-testid="`layer-${layer.id}`" :data-layer="layer.id"
      :class="['group/layer relative flex h-16 flex-col justify-center gap-1.5 border-b border-muted pl-3 pr-2', selected ? 'bg-accent-subtle' : 'hover:bg-hover']"
      @click="rt.select(ref_, $event.shiftKey ? 'add' : $event.metaKey || $event.ctrlKey ? 'toggle' : 'replace')">
      <div class="flex h-4 items-center gap-2" draggable="true" title="Drag to reorder layers, or onto a region to show the layer there"
        @dragstart="startDrag($event, { type: 'entities', refs: [{ ...ref_, parentId: tlId }] }, layer.name)">
        <GripVertical :size="10" class="-ml-2.5 -mr-1.5 shrink-0 cursor-grab text-fg-muted opacity-0 group-hover/layer:opacity-100" />
        <span class="size-2 shrink-0 rounded-xs" :style="{ background: layer.color }" />
        <span class="text-md text-fg-muted tabular">{{ index + 1 }}</span>
        <span class="flex min-w-0 flex-1 text-md"><InlineName :entity="ref_" :name="layer.name" /></span>
        <IconButton :size="18" :title="layer.visible ? 'Hide layer' : 'Show layer'" :active="!layer.visible" @click.stop="set('visible', !layer.visible)">
          <component :is="layer.visible ? Eye : EyeOff" :size="14" />
        </IconButton>
        <IconButton :size="18" :title="layer.locked ? 'Unlock layer' : 'Lock layer'" :active="layer.locked" @click.stop="set('locked', !layer.locked)">
          <component :is="layer.locked ? Lock : LockOpen" :size="14" />
        </IconButton>
      </div>
      <div class="flex items-center gap-2" @click.stop>
        <div class="w-[118px] shrink-0 [&_button]:h-6 [&_button]:text-sm" :title="'Where this layer is shown'">
          <Select v-model="target" :options="options" :testid="`layer-target-${layer.id}`" />
        </div>
        <SliderField class="min-w-0 flex-1" compact :model-value="layer.opacity" @update:model-value="(v) => set('opacity', v, `layer-opacity-${layer.id}`)" />
      </div>
    </div>
  </EntityMenu>
</template>
