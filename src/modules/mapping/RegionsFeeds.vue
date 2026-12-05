<script setup lang="ts">
// Regions & Feeds (Figma 136:5361): region groups (expandable) and loose regions with what feeds them,
// LIVE / warning state and the displays they reach. Drop content on a row to feed it (UC3, UC6, UF4).
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, Group, SquarePlus, Trash2, TriangleAlert } from 'lucide-vue-next'
import type { EntityRef, Id, Region } from '@/core/model'
import { byId, groupSize, resolveSignal } from '@/core/resolve'
import { dragging, readDrop, startDrag } from '@/core/dnd'
import { registerSelectAll, runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import FilterChips from '@/ui/FilterChips.vue'
import ListRow from '@/ui/ListRow.vue'
import EntityMenu from '@/ui/EntityMenu.vue'
import InlineName from '@/ui/InlineName.vue'
import Pill from '@/ui/Pill.vue'
import IconButton from '@/ui/IconButton.vue'
import Button from '@/ui/Button.vue'
import LiveThumb from './LiveThumb.vue'
import { feedText, groupLayers, thumbSize } from './graph'
import { addToGroup, assignLayer, feed, groupRegions, newRegion, removeFromGroup } from './index'

const pj = useProject()
const rt = useRuntime()
const live = computed(() => resolveSignal(pj.liveDoc, rt.pcStatus))
const edit = computed(() => resolveSignal(pj.doc, rt.pcStatus))
const isLive = (rid: Id) => !!live.value.regions[rid]?.live
const groupLive = (gid: Id) => (byId(pj.doc.groups, gid)?.regionIds ?? []).some(isLive)

type F = 'all' | 'live' | 'preview'
const filter = ref<F>('all')
const pass = (l: boolean) => filter.value === 'all' || (filter.value === 'live') === l
const counts = computed(() => {
  const ls = [...pj.doc.groups.map((g) => groupLive(g.id)), ...pj.doc.regions.map((r) => isLive(r.id))]
  return { all: ls.length, live: ls.filter(Boolean).length, preview: ls.filter((x) => !x).length }
})
const chips = computed(() => [{ value: 'all' as F, label: 'All', count: counts.value.all }, { value: 'live' as F, label: 'Live', count: counts.value.live }, { value: 'preview' as F, label: 'Preview only', count: counts.value.preview }])

const collapsed = reactive(new Set<Id>())
const groups = computed(() => pj.doc.groups.map((g) => ({ g, members: g.regionIds.map((id) => byId(pj.doc.regions, id)).filter((r): r is Region => !!r) }))
  .filter(({ g, members }) => pass(groupLive(g.id)) || members.some((m) => pass(isLive(m.id)))))
const loose = computed(() => pj.doc.regions.filter((r) => (!r.groupId || !byId(pj.doc.groups, r.groupId)) && pass(isLive(r.id))))

/** feed on the outputs, plus "Preview: …" when the prepared state differs */
function feedOf(ref: { kind: 'region' | 'group'; id: Id }) {
  const l = feedText(pj.liveDoc, ref)
  const p = feedText(pj.doc, ref)
  return { text: l || 'No content', preview: p !== l ? p || 'No content' : null }
}
/** displays reached through the region's mapped outputs (falls back to "PC output"), or the regions showing its output */
function reach(rid: Id): string {
  const maps = pj.doc.mappings.filter((m) => m.regionId === rid)
  const on = edit.value.regions[rid]?.usedBy ?? []
  if (!maps.length) return on.length ? `shown on ${on.map((id) => byId(pj.doc.regions, id)?.name).join(', ')}` : ''
  return maps.map((m) => pj.doc.displays.find((d) => d.pcId === m.pcId && d.outputId === m.outputId)?.name
    ?? `${byId(pj.doc.pcs, m.pcId)?.name} ${byId(pj.doc.pcs, m.pcId)?.outputs.find((o) => o.id === m.outputId)?.name}`).join(', ')
}
const warnings = (rid: Id) => edit.value.regions[rid]?.warnings ?? []
const groupWarnings = (gid: Id) => [...new Set((byId(pj.doc.groups, gid)?.regionIds ?? []).flatMap(warnings))]

/** flattened visible rows (Shift-click range, select all) */
const rows = computed<EntityRef[]>(() => [
  ...groups.value.flatMap(({ g, members }) => [{ kind: 'group' as const, id: g.id }, ...(collapsed.has(g.id) ? [] : members.map((r) => ({ kind: 'region' as const, id: r.id })))]),
  ...loose.value.map((r) => ({ kind: 'region' as const, id: r.id })),
])
registerSelectAll('regions', () => rows.value)
/** Shift-click selects the range of same-kind rows between the anchor and the click */
function click(e: MouseEvent, r: EntityRef) { rt.clickSelect(r, e, rows.value.filter((x) => x.kind === r.kind)) }
function drag(e: DragEvent, id: Id) {
  const refs = rt.isSelected('region', id) ? rt.selection.filter((s) => s.kind === 'region') : [{ kind: 'region' as const, id }]
  startDrag(e, { type: 'entities', refs }, byId(pj.doc.regions, id)?.name)
}

// drops: content onto a row feeds it; regions onto a group row join it, onto the list root leave their group
const over = ref<string | null>(null)
const keyAt = (e: DragEvent) => ((e.target as HTMLElement).closest('[data-drop]') as HTMLElement | null)?.dataset.drop ?? ''
function onOver(e: DragEvent) {
  const d = dragging.value
  const key = keyAt(e)
  const layer = d?.type === 'entities' && d.refs.length === 1 && d.refs[0].kind === 'layer'
  const ok = d?.type === 'source' || layer ? !!key : d?.type === 'entities' && d.refs.every((r) => r.kind === 'region') && (key.startsWith('group:') || key === '')
  if (!ok) { over.value = null; return }
  e.preventDefault()
  over.value = key
}
function onDrop(e: DragEvent) {
  const key = keyAt(e)
  over.value = null
  const d = readDrop(e)
  if (!d) return
  e.preventDefault()
  const [kind, id] = key.split(':') as ['region' | 'group', Id]
  if (d.type === 'source' && id) return feed({ kind, id }, d.source)
  if (d.type !== 'entities') return
  if (id && assignLayer(d.refs, { kind, id })) return
  const rids = d.refs.filter((r) => r.kind === 'region').map((r) => r.id)
  if (kind === 'group') { addToGroup(rids, id); collapsed.delete(id) }
  else if (!key) removeFromGroup(rids.filter((r) => byId(pj.doc.regions, r)?.groupId))
}

const list = ref<HTMLElement>()
watch(() => rt.revealTick, () => {
  const r = rt.primary
  if (r?.kind !== 'region' && r?.kind !== 'group') return
  const gid = r.kind === 'region' ? byId(pj.doc.regions, r.id)?.groupId : null
  if (gid) collapsed.delete(gid)
  void nextTick(() => list.value?.querySelector(`[data-drop="${r.kind}:${r.id}"]`)?.scrollIntoView({ block: 'nearest' }))
})
const selectedRegions = computed(() => rt.selection.filter((s) => s.kind === 'region').map((s) => s.id))
const deletable = computed(() => rt.selection.filter((s) => s.kind === 'region' || s.kind === 'group'))
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-bg text-fg" data-testid="regions-pane">
    <div class="shrink-0 px-2 pt-1 pb-2"><FilterChips v-model="filter" :options="chips" testid="region-filter" /></div>

    <div ref="list" class="min-h-0 flex-1 overflow-auto px-2 pb-2" data-drop="" :class="over === '' && 'bg-accent-subtle/40'" @dragover="onOver" @dragleave="over = null" @drop="onDrop">
      <div v-for="{ g, members } in groups" :key="g.id" class="mb-0.5">
        <EntityMenu :entity="{ kind: 'group', id: g.id }">
          <ListRow :selected="rt.isSelected('group', g.id)" :height="48" :data-testid="`group-row-${g.id}`" :data-drop="`group:${g.id}`"
            :class="over === `group:${g.id}` && 'outline outline-1 outline-dashed outline-accent bg-accent-subtle'" @click="click($event, { kind: 'group', id: g.id })">
            <button class="-ml-1 text-fg-muted hover:text-fg" :aria-label="collapsed.has(g.id) ? 'Expand' : 'Collapse'" @click.stop="collapsed.has(g.id) ? collapsed.delete(g.id) : collapsed.add(g.id)">
              <component :is="collapsed.has(g.id) ? ChevronRight : ChevronDown" :size="12" />
            </button>
            <div class="flex w-14 shrink-0 justify-center"><LiveThumb :layers="groupLayers(pj.doc, g.id)" v-bind="thumbSize(groupSize(pj.doc, g.id).width, groupSize(pj.doc, g.id).height, 56, 32)" :label="false" /></div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 text-md font-strong"><span class="size-2 shrink-0 rounded-xs bg-node-group" /><InlineName :entity="{ kind: 'group', id: g.id }" :name="g.name" /></div>
              <div class="truncate text-sm text-fg-muted tabular">{{ groupSize(pj.doc, g.id).width }}×{{ groupSize(pj.doc, g.id).height }} · {{ members.length }} regions</div>
            </div>
            <div class="flex max-w-[42%] shrink-0 flex-col items-end gap-1">
              <Pill v-if="groupLive(g.id)" tone="danger" dot>LIVE</Pill>
              <span v-else-if="groupWarnings(g.id).length" :title="groupWarnings(g.id).join('\n')"><TriangleAlert :size="12" class="text-warning" /></span>
              <span v-if="feedOf({ kind: 'group', id: g.id }).preview" class="max-w-full truncate text-sm text-accent" :title="`Live: ${feedOf({ kind: 'group', id: g.id }).text}`">Preview: {{ feedOf({ kind: 'group', id: g.id }).preview }}</span>
              <span v-else class="max-w-full truncate text-sm text-fg-muted">{{ feedOf({ kind: 'group', id: g.id }).text }}</span>
            </div>
          </ListRow>
        </EntityMenu>
        <div v-if="!collapsed.has(g.id)" class="ml-5 flex flex-col gap-0.5 py-0.5">
          <EntityMenu v-for="r in members" :key="r.id" :entity="{ kind: 'region', id: r.id }">
            <ListRow :selected="rt.isSelected('region', r.id)" :height="44" :data-testid="`region-row-${r.id}`" :data-drop="`region:${r.id}`" draggable="true"
              :class="over === `region:${r.id}` && 'outline outline-1 outline-dashed outline-accent bg-accent-subtle'" @dragstart="drag($event, r.id)" @click="click($event, { kind: 'region', id: r.id })">
              <div class="flex w-12 shrink-0 justify-center"><LiveThumb :layers="[{ regionId: r.id }]" v-bind="thumbSize(r.width, r.height, 48, 27)" :label="false" /></div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 text-md font-strong"><span class="size-2 shrink-0 rounded-xs bg-node-region" /><InlineName :entity="{ kind: 'region', id: r.id }" :name="r.name" /></div>
                <div :class="['truncate text-sm tabular', reach(r.id) ? 'text-fg-muted' : 'text-warning']">{{ r.width }}×{{ r.height }} · {{ reach(r.id) || 'Not mapped' }}</div>
              </div>
              <div class="flex max-w-[42%] shrink-0 flex-col items-end gap-1">
                <Pill v-if="isLive(r.id)" tone="danger" dot>LIVE</Pill>
                <span v-else-if="warnings(r.id).length" :title="warnings(r.id).join('\n')"><TriangleAlert :size="12" class="text-warning" /></span>
                <span v-if="feedOf({ kind: 'region', id: r.id }).preview" class="max-w-full truncate text-sm text-accent">Preview: {{ feedOf({ kind: 'region', id: r.id }).preview }}</span>
                <span v-else class="max-w-full truncate text-sm text-fg-muted">{{ feedOf({ kind: 'region', id: r.id }).text }}</span>
              </div>
            </ListRow>
          </EntityMenu>
          <div v-if="!members.length" class="px-2 py-1 text-sm text-fg-muted">Empty – drag regions here</div>
        </div>
      </div>

      <EntityMenu v-for="r in loose" :key="r.id" :entity="{ kind: 'region', id: r.id }">
        <ListRow :selected="rt.isSelected('region', r.id)" :height="48" class="mb-0.5" :data-testid="`region-row-${r.id}`" :data-drop="`region:${r.id}`" draggable="true"
          :class="over === `region:${r.id}` && 'outline outline-1 outline-dashed outline-accent bg-accent-subtle'" @dragstart="drag($event, r.id)" @click="click($event, { kind: 'region', id: r.id })">
          <div class="flex w-14 shrink-0 justify-center"><LiveThumb :layers="[{ regionId: r.id }]" v-bind="thumbSize(r.width, r.height, 56, 32)" :label="false" /></div>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 text-md font-strong"><span class="size-2 shrink-0 rounded-xs bg-node-region" /><InlineName :entity="{ kind: 'region', id: r.id }" :name="r.name" /></div>
            <div :class="['truncate text-sm tabular', reach(r.id) ? 'text-fg-muted' : 'text-warning']">{{ r.width }}×{{ r.height }} · {{ reach(r.id) || 'Not mapped' }}</div>
          </div>
          <div class="flex max-w-[42%] shrink-0 flex-col items-end gap-1">
            <Pill v-if="isLive(r.id)" tone="danger" dot>LIVE</Pill>
            <span v-else-if="warnings(r.id).length" :title="warnings(r.id).join('\n')"><TriangleAlert :size="12" class="text-warning" /></span>
            <span v-if="feedOf({ kind: 'region', id: r.id }).preview" class="max-w-full truncate text-sm text-accent">Preview: {{ feedOf({ kind: 'region', id: r.id }).preview }}</span>
            <span v-else class="max-w-full truncate text-sm text-fg-muted">{{ feedOf({ kind: 'region', id: r.id }).text }}</span>
          </div>
        </ListRow>
      </EntityMenu>
      <div v-if="!groups.length && !loose.length" class="px-2 py-6 text-center text-md text-fg-muted">No regions{{ filter !== 'all' ? ' match' : ' yet' }}.</div>
      <div class="px-2 pt-2 text-sm text-fg-muted">Tip: drag media, a playlist, a timeline or a timeline layer onto a row to show it there.</div>
    </div>

    <div class="flex shrink-0 items-center gap-1 border-t border-muted px-2 h-8 text-sm text-fg-muted">
      <IconButton title="New region" data-testid="region-new" @click="newRegion()"><SquarePlus :size="12" /></IconButton>
      <Button variant="ghost" data-testid="regions-group-selected" :title="selectedRegions.length ? 'Group the selected regions (⌘G)' : 'Select regions first (Shift-click), then group them'"
        :disabled="!selectedRegions.length" @click="groupRegions(selectedRegions)"><Group :size="12" />Group{{ selectedRegions.length > 1 ? ` ${selectedRegions.length}` : '' }}</Button>
      <IconButton :title="deletable.length ? `Delete the ${deletable.length} selected` : 'Select regions or groups to delete'" data-testid="regions-delete" :disabled="!deletable.length"
        @click="runCommand('entity.delete', deletable[deletable.length - 1])"><Trash2 :size="12" /></IconButton>
      <span class="flex-1" />
      <span>{{ counts.all }} feeds · {{ counts.live }} live · {{ counts.preview }} preview</span>
    </div>
  </div>
</template>
