<script setup lang="ts">
// Custom Vue Flow nodes of the mapping graph (Figma 78:1365): PC with outputs, Region, Region Group.
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { Spline } from 'lucide-vue-next'
import type { EntityRef, Id } from '@/core/model'
import { byId, groupSize, resolveSignal } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import EntityMenu from '@/ui/EntityMenu.vue'
import InlineName from '@/ui/InlineName.vue'
import TypeTag from '@/ui/TypeTag.vue'
import Pill from '@/ui/Pill.vue'
import LiveThumb from './LiveThumb.vue'
import { groupLayers, outsideOf, thumbSize } from './graph'
import { now } from '@/modules/devices/simulator'

const p = defineProps<{ kind: 'pc' | 'region' | 'group'; id: Id; dim?: boolean; dropKey?: string | null }>()
const pj = useProject()
const rt = useRuntime()
const signal = computed(() => resolveSignal(pj.liveDoc, rt.pcStatus))
const ref_ = computed<EntityRef>(() => ({ kind: p.kind, id: p.id }))
const selected = computed(() => rt.isSelected(p.kind, p.id))

const pc = computed(() => (p.kind === 'pc' ? byId(pj.doc.pcs, p.id) : undefined))
const status = computed(() => rt.pcs[p.id]?.status ?? 'offline')
const offline = computed(() => status.value === 'offline' || status.value === 'booting')
const DOT = { online: 'bg-success', warning: 'bg-warning', offline: 'bg-danger', booting: 'bg-accent' } as const
const identifying = computed(() => (rt.pcs[p.id]?.identifyUntil ?? 0) > now.value)
const outLayers = (outputId: Id) => pj.doc.mappings.filter((m) => m.outputId === outputId).map((m) => ({ regionId: m.regionId, rect: m.crop }))

const region = computed(() => (p.kind === 'region' ? byId(pj.doc.regions, p.id) : undefined))
const group = computed(() => (p.kind === 'group' ? byId(pj.doc.groups, p.id) : undefined))
const members = computed(() => (group.value?.regionIds ?? []).map((id) => byId(pj.doc.regions, id)).filter((r) => !!r))
const gsize = computed(() => groupSize(pj.doc, p.id))
const gLayers = computed(() => groupLayers(pj.doc, p.id))
const live = (rid: Id) => !!signal.value.regions[rid]?.live
const warn = (rid: Id) => [...(signal.value.regions[rid]?.warnings ?? []), ...pj.doc.mappings.filter((m) => m.regionId === rid).map((m) => outsideOf(pj.doc, m)).filter(Boolean)].join('\n')
// thumbnails keep the aspect ratio of the real resolution
const gThumb = computed(() => thumbSize(gsize.value.width, gsize.value.height, 206, 150))

function pick(e: MouseEvent, r: EntityRef) { rt.select(r, e.shiftKey ? 'add' : e.metaKey || e.ctrlKey ? 'toggle' : 'replace') }
const ring = (key: string, sel: boolean) => [p.dropKey === key && 'outline-2 outline-dashed outline-accent', sel && 'border-accent shadow-[0_0_0_3px_var(--color-accent-subtle),0_0_18px_var(--color-accent-subtle)]']
</script>

<template>
  <EntityMenu :entity="ref_">
    <!-- PC: one row per output with a live thumbnail and an output handle -->
    <div v-if="pc" :data-ref="`pc:${id}`" :class="['w-[160px] rounded-md border border-muted bg-surface/80 pb-1 transition-opacity', dim && 'opacity-40', ...ring(`pc:${id}`, selected)]">
      <div class="px-2.5 pt-2 pb-1.5 border-b border-muted">
        <div class="flex items-center gap-1.5">
          <span class="flex min-w-0 flex-1 text-lg font-strong"><InlineName :entity="ref_" :name="pc.name" /></span>
          <TypeTag kind="pc" />
          <span :class="['size-1.5 shrink-0 rounded-full', DOT[status]]" :title="status" />
        </div>
        <div class="mt-0.5 flex items-center gap-1 text-sm text-fg-muted tabular">
          <span class="min-w-0 flex-1 truncate">{{ pc.ip }} · {{ pc.outputs.length }} output{{ pc.outputs.length > 1 ? 's' : '' }}</span>
          <Pill v-if="identifying" tone="accent" class="animate-pulse">Identify</Pill>
          <Pill v-else-if="status !== 'online'" :tone="status === 'warning' ? 'warning' : status === 'booting' ? 'accent' : 'danger'" :title="rt.pcs[id]?.reason">
            {{ status === 'warning' ? 'Warning' : status === 'booting' ? 'Booting' : 'Offline' }}
          </Pill>
        </div>
      </div>
      <div v-for="o in pc.outputs" :key="o.id" class="relative px-2.5 py-1" @click.stop="pick($event, { kind: 'output', id: o.id, parentId: pc.id })">
        <div class="mb-1 flex items-center text-sm leading-none"><span class="flex-1 font-strong">{{ o.name }}</span><span class="text-fg-muted tabular">{{ o.width }}×{{ o.height }}</span></div>
        <LiveThumb :layers="outLayers(o.id)" :offline="offline" v-bind="thumbSize(o.width, o.height, 138, 104)" :class="rt.isSelected('output', o.id) && 'outline-2 outline-accent'">
          <Pill v-if="o.warped" class="absolute bottom-1 left-1 bg-bg/80" tone="warning"><Spline :size="9" />Warped</Pill>
        </LiveThumb>
        <Handle :id="o.id" type="source" :position="Position.Right" :data-testid="`handle-${o.id}`" class="!top-3 !bg-accent" :title="`Drag to a region to show it on ${pc.name} ${o.name}`" />
      </div>
    </div>

    <!-- Region: input handle, name, size, LIVE, thumbnail -->
    <div v-else-if="region" :data-ref="`region:${id}`" :class="['relative w-[160px] rounded-md border border-muted bg-surface/80 transition-opacity', dim && 'opacity-40', ...ring(`region:${id}`, selected)]">
      <Handle :id="id" type="target" :position="Position.Left" :data-testid="`handle-${id}`" class="!top-5 !bg-node-region" />
      <div class="px-2.5 pt-2 pb-1.5 border-b border-muted">
        <div class="flex items-center gap-1.5">
          <span class="flex min-w-0 flex-1 text-lg font-strong"><InlineName :entity="ref_" :name="region.name" /></span>
          <TypeTag kind="region" />
        </div>
        <div class="mt-0.5 flex items-center gap-1 text-sm text-fg-muted tabular">
          <span class="flex-1">{{ region.width }}×{{ region.height }}</span>
          <Pill v-if="live(id)" tone="danger" dot data-testid="live-badge">LIVE</Pill>
          <span v-else-if="warn(id)" class="text-warning" :title="warn(id)">⚠</span>
        </div>
      </div>
      <div class="flex justify-center p-2.5"><LiveThumb :layers="[{ regionId: id }]" v-bind="thumbSize(region.width, region.height, 136, 136)" /></div>
    </div>

    <!-- Group: nested region rows, each with its own input handle -->
    <div v-else-if="group" :data-ref="`group:${id}`" :class="['w-[230px] rounded-md border border-muted bg-surface/80 transition-opacity', dim && 'opacity-40', ...ring(`group:${id}`, selected)]">
      <div class="px-2.5 pt-2 pb-1.5">
        <div class="flex items-center gap-1.5">
          <span class="flex min-w-0 flex-1 text-lg font-strong"><InlineName :entity="ref_" :name="group.name" /></span>
          <TypeTag kind="group" />
        </div>
        <div class="mt-0.5 flex items-center gap-1 text-sm text-fg-muted tabular">
          <span class="flex-1">{{ members.length }} region{{ members.length === 1 ? '' : 's' }} · {{ gsize.width }}×{{ gsize.height }}</span>
          <Pill v-if="members.some((r) => live(r.id))" tone="danger" dot>LIVE</Pill>
        </div>
      </div>
      <div class="flex justify-center border-t border-muted p-2.5 pb-1">
        <LiveThumb v-if="members.length" :layers="gLayers" v-bind="gThumb" />
        <div v-else class="w-full rounded-sm border border-dashed border-muted px-2 py-3 text-center text-sm text-fg-muted">Drag regions here, or select regions and press Group</div>
      </div>
      <div class="flex flex-col gap-1 px-2.5 pb-2.5 pt-1">
        <EntityMenu v-for="r in members" :key="r.id" :entity="{ kind: 'region', id: r.id }">
        <div :data-ref="`region:${r.id}`" :data-testid="`node-member-${r.id}`" @contextmenu.stop
          :class="['relative flex items-center gap-2 rounded-sm border bg-bg px-1.5 py-1', rt.isSelected('region', r.id) ? 'border-accent-border bg-accent-subtle' : 'border-transparent', dropKey === `region:${r.id}` && 'outline-2 outline-dashed outline-accent']"
          @click.stop="pick($event, { kind: 'region', id: r.id })">
          <Handle :id="r.id" type="target" :position="Position.Left" :data-testid="`handle-${r.id}`" class="!-left-[16px] !bg-node-group" />
          <div class="flex w-8 shrink-0 justify-center"><LiveThumb :layers="[{ regionId: r.id }]" v-bind="thumbSize(r.width, r.height, 32, 24)" :label="false" /></div>
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-strong">{{ r.name }}</div>
            <div class="text-sm text-fg-muted tabular">{{ r.width }}×{{ r.height }}</div>
          </div>
          <span v-if="live(r.id)" class="size-1.5 rounded-full bg-danger" title="LIVE" />
          <span v-else-if="warn(r.id)" class="text-sm text-warning" :title="warn(r.id)">⚠</span>
        </div>
        </EntityMenu>
      </div>
    </div>
  </EntityMenu>
</template>
