<script setup lang="ts">
// Displays (Figma 136:5077): projectors / TVs / LED walls by room; status comes from the PC driving them.
import { computed } from 'vue'
import { Grid2x2, Projector, Tv } from 'lucide-vue-next'
import type { Display } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import StatusBadge from '@/ui/StatusBadge.vue'
import Pill from '@/ui/Pill.vue'
import InlineName from '@/ui/InlineName.vue'
import DeviceTree, { type TreeItem } from './DeviceTree.vue'
import { now } from './simulator'

const pj = useProject()
const rt = useRuntime()
const KIND_ICON = { projector: Projector, tv: Tv, led: Grid2x2 } as const

const src = (d: Display) => {
  const pc = byId(pj.doc.pcs, d.pcId)
  return { pc, out: pc?.outputs.find((o) => o.id === d.outputId) }
}
/** regions shown by the output this display hangs on */
const regionsOf = (d: Display) => pj.doc.mappings.filter((m) => m.outputId === d.outputId && m.pcId === d.pcId).map((m) => byId(pj.doc.regions, m.regionId)?.name).filter(Boolean).join(', ')
const items = computed<TreeItem[]>(() => pj.doc.displays.map((d) => {
  const { pc, out } = src(d)
  return { id: d.id, name: d.name, folderId: d.folderId, status: d.pcId ? rt.pcs[d.pcId]?.status ?? 'offline' : 'none', search: [d.name, d.kind, pc?.name, out?.name, regionsOf(d)].join(' ') }
}))
const dOf = (id: string) => byId(pj.doc.displays, id)!
const identifying = (d: Display) => !!d.pcId && (rt.pcs[d.pcId]?.identifyUntil ?? 0) > now.value
const rooms = computed(() => pj.doc.folders.filter((f) => f.scope === 'displays').length)
</script>

<template>
  <div class="h-full" data-testid="displays-pane">
    <DeviceTree kind="display" scope="displays" :items="items" :noun="['display', 'displays']" placeholder="Search displays…">
      <template #row="{ item }">
        <div :class="['flex size-7 shrink-0 items-center justify-center rounded-sm border border-muted bg-surface', identifying(dOf(item.id)) && 'animate-pulse border-accent text-accent']">
          <component :is="KIND_ICON[dOf(item.id).kind]" :size="14" class="text-fg-muted" />
        </div>
        <div class="min-w-0 flex-1 py-1">
          <div class="flex text-md font-strong"><InlineName :entity="{ kind: 'display', id: item.id }" :name="item.name" /></div>
          <div class="truncate text-sm text-fg-muted tabular">
            {{ dOf(item.id).width }}×{{ dOf(item.id).height }} · {{ src(dOf(item.id)).pc ? `${src(dOf(item.id)).pc!.name} · ${src(dOf(item.id)).out?.name ?? '—'}` : 'No PC' }}
          </div>
        </div>
        <div class="flex min-w-0 shrink flex-col items-end gap-1 py-1">
          <Pill v-if="identifying(dOf(item.id))" tone="accent">Identifying</Pill>
          <StatusBadge v-else-if="item.status !== 'none'" :status="item.status" />
          <Pill v-else>Not connected</Pill>
          <span class="max-w-32 truncate text-sm text-fg-muted">{{ regionsOf(dOf(item.id)) ? `→ ${regionsOf(dOf(item.id))}` : 'Not mapped' }}</span>
        </div>
      </template>
      <template #footer>{{ pj.doc.displays.length }} displays · {{ rooms }} rooms</template>
    </DeviceTree>
  </div>
</template>
