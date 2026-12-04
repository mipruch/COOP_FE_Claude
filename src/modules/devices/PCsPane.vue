<script setup lang="ts">
// PC Browser (Figma 78:1360): PCs organised in folders, live status, search & filters (UC8–UC10).
import { computed } from 'vue'
import { Server } from 'lucide-vue-next'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import StatusBadge from '@/ui/StatusBadge.vue'
import InlineName from '@/ui/InlineName.vue'
import DeviceTree, { type TreeItem } from './DeviceTree.vue'
import { ago, now } from './simulator'

const pj = useProject()
const rt = useRuntime()
const items = computed<TreeItem[]>(() => pj.doc.pcs.map((pc) => ({
  id: pc.id, name: pc.name, folderId: pc.folderId, status: rt.pcs[pc.id]?.status ?? 'offline',
  search: [pc.name, pc.ip, pc.mac, pc.gpu.model, pc.os].join(' '),
})))
const pcOf = (id: string) => pj.doc.pcs.find((p) => p.id === id)!
const DOT = { online: 'bg-success', warning: 'bg-warning', offline: 'bg-danger', booting: 'bg-accent' } as const

function detail(id: string): string {
  const r = rt.pcs[id]
  if (!r) return 'Unknown'
  if (r.status === 'online') return `GPU ${r.metrics.gpu} % · ${r.metrics.temp} °C`
  if (r.status === 'warning') return r.reason ?? (r.showRunning ? 'Show running' : 'Needs attention')
  if (r.status === 'booting') return 'Starting up…'
  return r.reason === 'Restarting' ? 'Restarting…' : `Last seen ${ago(r.lastSeen, now.value)}`
}
</script>

<template>
  <div class="h-full" data-testid="pcs-pane">
    <DeviceTree kind="pc" scope="pcs" :items="items" :noun="['PC', 'PCs']" placeholder="Search PCs, IP, MAC, GPU…">
      <template #row="{ item }">
        <div class="relative flex size-7 shrink-0 items-center justify-center rounded-sm border border-muted bg-surface">
          <Server :size="14" class="text-fg-muted" />
          <span :class="['absolute -bottom-0.5 -left-0.5 size-2 rounded-full ring-2 ring-bg', DOT[rt.pcs[item.id]?.status ?? 'offline']]" />
        </div>
        <div class="min-w-0 flex-1 py-1">
          <div class="flex text-md font-strong"><InlineName :entity="{ kind: 'pc', id: item.id }" :name="item.name" /></div>
          <div class="truncate text-sm text-fg-muted tabular">{{ pcOf(item.id).ip }} · {{ pcOf(item.id).outputs.length }} out</div>
        </div>
        <div class="flex min-w-0 shrink flex-col items-end gap-1 py-1">
          <StatusBadge :status="rt.pcs[item.id]?.status ?? 'offline'" />
          <span class="max-w-36 truncate text-sm text-fg-muted tabular" :title="rt.pcs[item.id]?.reason" data-testid="pc-status-text">{{ detail(item.id) }}</span>
        </div>
      </template>
      <template #footer>{{ rt.pcCounts.total }} PCs · {{ rt.pcCounts.offline }} offline</template>
    </DeviceTree>
  </div>
</template>
