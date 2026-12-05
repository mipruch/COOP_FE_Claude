<script lang="ts">
import { reactive } from 'vue'
// folder open/closed is view state, not document state (would create undo steps / Preview diffs)
const collapsed = reactive(new Map<string, boolean>())
</script>
<script setup lang="ts">
// Asset Browser (Figma 78:1370) – UC1 upload, UC2 search & pick. Folder tree, type filter,
// distribution badges, drag to timeline/playlist/regions, drop OS files to upload. Playlists live in the
// Timelines & Playlists browser only.
import { computed, nextTick, ref, watch } from 'vue'
import { FolderPlus, Upload, ChevronsDownUp, ChevronsUpDown, FileUp, Trash2 } from 'lucide-vue-next'
import type { Asset, EntityRef, Folder, Id } from '@/core/model'
import { fmtBytes, currentVersion } from '@/core/resolve'
import { assetUrl, versionUrl } from '@/core/media'
import { dragging, hasFiles, readDrop, startDrag } from '@/core/dnd'
import { registerSelectAll, runCommand, shortcutLabel } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { ensurePanel } from '@/shell/dock'
import Pane from '@/ui/Pane.vue'
import SearchField from '@/ui/SearchField.vue'
import Button from '@/ui/Button.vue'
import IconButton from '@/ui/IconButton.vue'
import FilterChips from '@/ui/FilterChips.vue'
import FolderHeader from '@/ui/FolderHeader.vue'
import ListRow from '@/ui/ListRow.vue'
import Thumb from '@/ui/Thumb.vue'
import SyncBadge from '@/ui/SyncBadge.vue'
import EntityMenu from '@/ui/EntityMenu.vue'
import InlineName from '@/ui/InlineName.vue'
import EmptyState from '@/ui/EmptyState.vue'
import { syncSummary } from './distribution'
import { assetMeta } from './format'
import { moveAssets } from './index'
import { ACCEPT } from './ingest'

const pj = useProject()
const rt = useRuntime()
const q = ref('')
type T = 'all' | 'video' | 'audio' | 'image'
const type = ref<T>('all')

const folders = computed(() => pj.doc.folders.filter((f) => f.scope === 'assets'))
for (const f of pj.doc.folders) if (!collapsed.has(f.id)) collapsed.set(f.id, !!f.collapsed)
const isOpen = (id: Id) => !!q.value || !collapsed.get(id)
function toggle(id: Id) { collapsed.set(id, !collapsed.get(id)) }
function setAll(v: boolean) { for (const f of folders.value) collapsed.set(f.id, v) }

const match = (name: string) => name.toLowerCase().includes(q.value.trim().toLowerCase())
const assets = computed(() => pj.doc.assets.filter((a) => (type.value === 'all' || type.value === a.kind) && match(a.name)))
const jobs = computed(() => rt.transcode.filter((j) => !j.assetId && j.pending && (j.state === 'running' || j.state === 'queued')
  && (type.value === 'all' || type.value === j.pending.kind) && match(j.pending.name)))
const folderIds = computed(() => new Set(folders.value.map((f) => f.id)))
const groups = computed(() => folders.value.map((f) => ({
  folder: f,
  assets: assets.value.filter((a) => a.folderId === f.id),
  jobs: jobs.value.filter((j) => j.pending!.folderId === f.id),
  total: pj.doc.assets.filter((a) => a.folderId === f.id).length,
})).filter((g) => !q.value && type.value === 'all' || g.assets.length || g.jobs.length))
const loose = computed(() => assets.value.filter((a) => !a.folderId || !folderIds.value.has(a.folderId)))
const looseJobs = computed(() => jobs.value.filter((j) => !j.pending!.folderId || !folderIds.value.has(j.pending!.folderId)))
/** visible assets in display order, for Shift-click ranges and select all */
const order = computed(() => [...groups.value.flatMap((g) => (isOpen(g.folder.id) ? g.assets : [])), ...loose.value].map((a): EntityRef => ({ kind: 'asset', id: a.id })))
registerSelectAll('assets', () => order.value)

const counts = computed(() => {
  return [
    { value: 'all' as T, label: 'All' },
    { value: 'video' as T, label: 'Video' },
    { value: 'audio' as T, label: 'Audio' },
    { value: 'image' as T, label: 'Image' },
  ]
})

function badge(a: Asset) {
  const job = rt.transcode.find((j) => j.assetId === a.id && (j.state === 'running' || j.state === 'queued'))
  if (job) return { state: 'transcoding' as const, label: job.state === 'running' ? `Converting ${Math.round(job.progress * 100)} %` : 'Queued' }
  return syncSummary(rt.distribution[a.id])
}
const missingIn = (f: Folder) => pj.doc.assets.filter((a) => a.folderId === f.id && syncSummary(rt.distribution[a.id])?.state === 'missing').length
const size = (a: Asset) => fmtBytes(currentVersion(a)?.sizeBytes ?? 0)

// ----- selection -----
const click = (e: MouseEvent, ref: EntityRef) => rt.clickSelect(ref, e, order.value)
/** what the footer's Delete removes: the selected assets, else the selected folders */
const toDelete = computed(() => rt.selection.filter((s) => s.kind === 'asset').at(-1) ?? rt.selection.filter((s) => s.kind === 'folder').at(-1))
const tip = (t: string, k: string) => `${t} (${shortcutLabel(k)})`

// ----- drag & drop -----
function dragAsset(e: DragEvent, a: Asset) {
  const refs = rt.isSelected('asset', a.id) ? rt.selection.filter((s) => s.kind === 'asset') : [{ kind: 'asset' as const, id: a.id }]
  startDrag(e, { type: 'source', source: { kind: 'asset', id: a.id }, refs }, a.name)
}
/** asset ids carried by the drag in progress */
const draggedAssets = (): Id[] => {
  const d = dragging.value
  if (!d) return []
  const refs = d.type === 'entities' ? d.refs : d.refs ?? (d.source.kind === 'asset' ? [{ kind: 'asset' as const, id: d.source.id }] : [])
  return refs.filter((r) => r.kind === 'asset').map((r) => r.id)
}
const over = ref<string | null>(null) // folder id, '' = top level, null = none
const filesOver = ref(false)
function onOver(e: DragEvent, target: string) {
  const files = hasFiles(e)
  if (!files && !draggedAssets().length) return
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) e.dataTransfer.dropEffect = files ? 'copy' : 'move'
  over.value = target
  filesOver.value = files
}
function onLeave(e: DragEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) { over.value = null; filesOver.value = false }
}
function onDrop(e: DragEvent, target: string) {
  e.preventDefault()
  e.stopPropagation()
  const folderId = target || null
  over.value = null
  filesOver.value = false
  const files = [...(e.dataTransfer?.files ?? [])]
  if (files.length) return void runCommand('media.upload', null, { files, folderId })
  const ids = draggedAssets()
  const p = readDrop(e)
  const refs = p ? (p.type === 'entities' ? p.refs : p.refs ?? [{ kind: p.source.kind, id: p.source.id }]) : []
  const all = [...new Set([...ids, ...refs.filter((r) => r.kind === 'asset').map((r) => r.id)])]
  if (all.length) moveAssets(all, folderId)
}

// ----- upload -----
const fileInput = ref<HTMLInputElement>()
function onPicked() {
  const files = [...(fileInput.value?.files ?? [])]
  if (fileInput.value) fileInput.value.value = ''
  if (files.length) runCommand('media.upload', rt.primary, { files })
}

// ----- reveal -----
const flash = ref<Id | null>(null)
watch(() => rt.revealTick, async () => {
  const p = rt.primary
  if (!p || (p.kind !== 'asset' && p.kind !== 'folder')) return
  const a = p.kind === 'asset' ? pj.doc.assets.find((x) => x.id === p.id) : null
  if (a?.folderId) collapsed.set(a.folderId, false)
  await nextTick()
  document.querySelector(`[data-testid="${p.kind === 'asset' ? 'asset-row' : 'folder'}-${p.id}"]`)?.scrollIntoView({ block: 'nearest' })
  flash.value = p.id
  setTimeout(() => (flash.value = null), 1200)
})
const thumbUrl = (a: Asset) => assetUrl(a)
</script>

<template>
  <Pane padded data-testid="assets-pane" class="relative" @dragover="onOver($event, '')" @dragleave="onLeave" @drop="onDrop($event, '')">
    <template #toolbar>
      <SearchField v-model="q" placeholder="Search assets…" data-testid="asset-search" />
    </template>

    <FilterChips v-model="type" :options="counts" class="mb-2" />

    <div role="tree" aria-label="Assets" class="flex flex-col gap-0.5">
      <!-- folders -->
      <div v-for="g in groups" :key="g.folder.id" :class="['rounded-sm', over === g.folder.id && 'bg-accent-subtle']"
        @dragover="onOver($event, g.folder.id)" @drop="onDrop($event, g.folder.id)">
        <EntityMenu :entity="{ kind: 'folder', id: g.folder.id }">
          <FolderHeader :data-testid="`folder-${g.folder.id}`" :name="g.folder.name" :open="isOpen(g.folder.id)" :color="g.folder.color"
            :count="`${g.total} asset${g.total === 1 ? '' : 's'}`" :alert="missingIn(g.folder) ? `${missingIn(g.folder)} missing` : undefined"
            :drop-target="over === g.folder.id" :selected="rt.isSelected('folder', g.folder.id) || flash === g.folder.id"
            @toggle="toggle(g.folder.id); rt.select({ kind: 'folder', id: g.folder.id })">
            <template #name><InlineName :entity="{ kind: 'folder', id: g.folder.id }" :name="g.folder.name" /></template>
          </FolderHeader>
        </EntityMenu>
        <div v-if="isOpen(g.folder.id)" class="flex flex-col gap-0.5 pl-4 pt-0.5">
          <template v-for="a in g.assets" :key="a.id">
            <EntityMenu :entity="{ kind: 'asset', id: a.id }">
              <ListRow :data-testid="`asset-row-${a.id}`" :selected="rt.isSelected('asset', a.id) || flash === a.id" draggable="true"
                @click="click($event, { kind: 'asset', id: a.id })" @dragstart="dragAsset($event, a)">
                <Thumb :url="thumbUrl(a)" :kind="a.kind" />
                <div class="min-w-0 flex-1">
                  <div class="flex text-md font-strong"><InlineName :entity="{ kind: 'asset', id: a.id }" :name="a.name" /></div>
                  <div class="truncate text-sm text-fg-muted mt-0.5">{{ assetMeta(a) }}</div>
                </div>
                <div class="flex shrink-0 flex-col items-end gap-1">
                  <SyncBadge v-if="badge(a)" v-bind="badge(a)!" data-testid="sync-badge" />
                  <span class="text-sm text-fg-muted tabular">{{ size(a) }}</span>
                </div>
              </ListRow>
            </EntityMenu>
          </template>
          <ListRow v-for="j in g.jobs" :key="j.id" dim :data-testid="`asset-job-${j.id}`" title="Being converted – it appears here when done" @click="ensurePanel('transcode')">
            <Thumb :url="versionUrl(j.pending!.version)" :kind="j.pending!.kind" />
            <div class="min-w-0 flex-1"><div class="truncate text-md font-strong">{{ j.pending!.name }}</div><div class="truncate text-sm text-fg-muted mt-0.5">{{ j.from }} → {{ j.to }}</div></div>
            <SyncBadge state="transcoding" :label="j.state === 'running' ? `Converting ${Math.round(j.progress * 100)} %` : 'Queued'" />
          </ListRow>
          <div v-if="!g.assets.length && !g.jobs.length" class="px-2 py-1.5 text-sm text-fg-muted">Empty – drag assets or files here</div>
        </div>
      </div>

      <!-- assets outside folders -->
      <EntityMenu v-for="a in loose" :key="a.id" :entity="{ kind: 'asset', id: a.id }">
        <ListRow :data-testid="`asset-row-${a.id}`" :selected="rt.isSelected('asset', a.id) || flash === a.id" draggable="true"
          @click="click($event, { kind: 'asset', id: a.id })" @dragstart="dragAsset($event, a)">
          <Thumb :url="thumbUrl(a)" :kind="a.kind" />
          <div class="min-w-0 flex-1">
            <div class="flex text-md font-strong"><InlineName :entity="{ kind: 'asset', id: a.id }" :name="a.name" /></div>
            <div class="truncate text-sm text-fg-muted mt-0.5">{{ assetMeta(a) }}</div>
          </div>
          <div class="flex shrink-0 flex-col items-end gap-1">
            <SyncBadge v-if="badge(a)" v-bind="badge(a)!" data-testid="sync-badge" />
            <span class="text-sm text-fg-muted tabular">{{ size(a) }}</span>
          </div>
        </ListRow>
      </EntityMenu>
      <ListRow v-for="j in looseJobs" :key="j.id" dim :data-testid="`asset-job-${j.id}`" @click="ensurePanel('transcode')">
        <Thumb :url="versionUrl(j.pending!.version)" :kind="j.pending!.kind" />
        <div class="min-w-0 flex-1"><div class="truncate text-md font-strong">{{ j.pending!.name }}</div><div class="truncate text-sm text-fg-muted mt-0.5">{{ j.from }} → {{ j.to }}</div></div>
        <SyncBadge state="transcoding" :label="j.state === 'running' ? `Converting ${Math.round(j.progress * 100)} %` : 'Queued'" />
      </ListRow>
    </div>

    <EmptyState v-if="!pj.doc.assets.length && !jobs.length" title="No media yet" hint="Drop video, audio or image files here, or click Upload.">
      <template #icon><FileUp :size="20" class="text-fg-muted mb-1" /></template>
    </EmptyState>
    <EmptyState v-else-if="q && !assets.length && !jobs.length" :title="`Nothing matches “${q}”`" hint="Check the spelling or clear the search.">
      <Button class="mt-2" @click="q = ''">Clear search</Button>
    </EmptyState>

    <!-- OS file drop overlay (UC1) -->
    <div v-if="filesOver" class="pointer-events-none absolute inset-1 z-10 flex flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-accent bg-accent-subtle" data-testid="asset-drop-overlay">
      <FileUp :size="22" class="text-accent" />
      <span class="text-lg font-strong text-accent">Drop to upload</span>
      <span class="text-sm text-fg-muted">{{ over ? `into ${pj.doc.folders.find((f) => f.id === over)?.name}` : 'to the top level – or drop on a folder' }}</span>
    </div>

    <template #footer>
      <IconButton data-testid="asset-upload" :title="tip('Upload video, audio or image files', 'mod+u')" @click="runCommand('media.upload', rt.primary)"><Upload :size="14" /></IconButton>
      <IconButton data-testid="assets-new-folder" :title="tip('New folder', 'mod+shift+f')" @click="runCommand('folder.new', null)"><FolderPlus :size="14" /></IconButton>
      <IconButton data-testid="assets-delete" :title="tip('Delete selected', 'delete')" :disabled="!toDelete" @click="runCommand('entity.delete', toDelete)"><Trash2 :size="14" /></IconButton>
      <IconButton title="Collapse all folders" @click="setAll(true)"><ChevronsDownUp :size="14" /></IconButton>
      <IconButton title="Expand all folders" @click="setAll(false)"><ChevronsUpDown :size="14" /></IconButton>
      <input ref="fileInput" type="file" multiple :accept="ACCEPT" class="hidden" data-testid="asset-file-input" @change="onPicked" />
      <span class="ml-auto tabular">{{ pj.doc.assets.length }} asset{{ pj.doc.assets.length === 1 ? '' : 's' }}</span>
    </template>
  </Pane>
</template>
