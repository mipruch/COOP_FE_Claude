<script lang="ts">
import { reactive } from 'vue'
// folder open/closed is view state, not document state (would create undo steps / Preview diffs)
const collapsed = reactive(new Map<string, boolean>())
</script>
<script setup lang="ts">
// Asset Browser (Figma 78:1370) – UC1 upload, UC2 search & pick. Folder tree, type filter,
// distribution badges, drag to timeline/playlist/regions, drop OS files to upload.
import { computed, nextTick, ref, watch } from 'vue'
import { FolderPlus, Upload, ChevronsDownUp, ChevronsUpDown, FileUp } from 'lucide-vue-next'
import type { Asset, EntityRef, Folder, Id, Playlist } from '@/core/model'
import { fmtBytes, fmtTime, currentVersion, sourceDuration } from '@/core/resolve'
import { assetUrl, versionUrl } from '@/core/media'
import { dragging, hasFiles, readDrop, startDrag } from '@/core/dnd'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { ensurePanel, reveal } from '@/shell/dock'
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
type T = 'all' | 'video' | 'audio' | 'image' | 'playlist'
const type = ref<T>('all')
const PL = '__playlists'

const folders = computed(() => pj.doc.folders.filter((f) => f.scope === 'assets'))
for (const f of pj.doc.folders) if (!collapsed.has(f.id)) collapsed.set(f.id, !!f.collapsed)
const isOpen = (id: Id) => !!q.value || !collapsed.get(id)
function toggle(id: Id) { collapsed.set(id, !collapsed.get(id)) }
function setAll(v: boolean) { for (const f of folders.value) collapsed.set(f.id, v); collapsed.set(PL, v) }

const match = (name: string) => name.toLowerCase().includes(q.value.trim().toLowerCase())
const assets = computed(() => pj.doc.assets.filter((a) => (type.value === 'all' || type.value === a.kind) && match(a.name)))
const playlists = computed(() => (type.value === 'all' || type.value === 'playlist' ? pj.doc.playlists.filter((p) => match(p.name)) : []))
const jobs = computed(() => rt.transcode.filter((j) => !j.assetId && j.pending && (j.state === 'running' || j.state === 'queued') && match(j.pending.name)))
const folderIds = computed(() => new Set(folders.value.map((f) => f.id)))
const groups = computed(() => folders.value.map((f) => ({
  folder: f,
  assets: assets.value.filter((a) => a.folderId === f.id),
  jobs: jobs.value.filter((j) => j.pending!.folderId === f.id),
  total: pj.doc.assets.filter((a) => a.folderId === f.id).length,
})).filter((g) => !q.value && type.value === 'all' || g.assets.length || g.jobs.length))
const loose = computed(() => assets.value.filter((a) => !a.folderId || !folderIds.value.has(a.folderId)))
const looseJobs = computed(() => jobs.value.filter((j) => !j.pending!.folderId || !folderIds.value.has(j.pending!.folderId)))
/** visible asset order, for Shift-click ranges */
const order = computed(() => [...groups.value.flatMap((g) => (isOpen(g.folder.id) ? g.assets : [])), ...loose.value].map((a) => a.id))

const counts = computed(() => {
  const n = (k: string) => pj.doc.assets.filter((a) => a.kind === k).length
  return [
    { value: 'all' as T, label: 'All', count: pj.doc.assets.length },
    { value: 'video' as T, label: 'Video', count: n('video') },
    { value: 'audio' as T, label: 'Audio', count: n('audio') },
    { value: 'image' as T, label: 'Image', count: n('image') },
    { value: 'playlist' as T, label: 'Playlists', count: pj.doc.playlists.length },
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
let anchor: Id | null = null
function click(e: MouseEvent, ref: EntityRef) {
  if (e.shiftKey && anchor && ref.kind === 'asset') {
    const ids = order.value
    const [i, j] = [ids.indexOf(anchor), ids.indexOf(ref.id)].sort((x, y) => x - y)
    if (i >= 0) {
      rt.select(null)
      for (const id of ids.slice(i, j + 1)) if (id !== ref.id) rt.select({ kind: 'asset', id }, 'add')
      rt.select(ref, 'add')
      return
    }
  }
  rt.select(ref, e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'add' : 'replace')
  anchor = ref.id
}

// ----- drag & drop -----
function dragAsset(e: DragEvent, a: Asset) {
  const refs = rt.isSelected('asset', a.id) ? rt.selection.filter((s) => s.kind === 'asset') : [{ kind: 'asset' as const, id: a.id }]
  startDrag(e, { type: 'source', source: { kind: 'asset', id: a.id }, refs }, a.name)
}
function dragPlaylist(e: DragEvent, p: Playlist) { startDrag(e, { type: 'source', source: { kind: 'playlist', id: p.id }, refs: [{ kind: 'playlist', id: p.id }] }, p.name) }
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
function openPlaylist(id: Id) { rt.openPlaylist = id; reveal({ kind: 'playlist', id }, { panel: 'playlist', workspace: 'playlist' }) }
const thumbUrl = (a: Asset) => assetUrl(a)
</script>

<template>
  <Pane data-testid="assets-pane" class="relative" @dragover="onOver($event, '')" @dragleave="onLeave" @drop="onDrop($event, '')">
    <template #toolbar>
      <SearchField v-model="q" placeholder="Search assets…" data-testid="asset-search" />
      <Button data-testid="asset-upload" title="Upload video, audio or image files (⌘U)" @click="runCommand('media.upload', rt.primary)"><Upload :size="12" />Upload</Button>
      <IconButton title="New folder (⇧⌘F)" bordered @click="runCommand('folder.new', null)"><FolderPlus :size="12" /></IconButton>
      <input ref="fileInput" type="file" multiple :accept="ACCEPT" class="hidden" data-testid="asset-file-input" @change="onPicked" />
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
            <SyncBadge state="transcoding" :label="j.state === 'running' ? `Converting ${Math.round(j.progress * 100)} %` : 'Waiting to convert'" />
          </ListRow>
          <div v-if="!g.assets.length && !g.jobs.length" class="px-2 py-1.5 text-sm text-fg-muted">Empty – drag assets or files here</div>
        </div>
      </div>

      <!-- playlists (Figma shows them in the library as playable sources) -->
      <div v-if="playlists.length">
        <FolderHeader name="Playlists" :open="isOpen(PL)" :count="`${pj.doc.playlists.length} playlist${pj.doc.playlists.length === 1 ? '' : 's'}`" @toggle="toggle(PL)" />
        <div v-if="isOpen(PL)" class="flex flex-col gap-0.5 pl-4 pt-0.5">
          <EntityMenu v-for="p in playlists" :key="p.id" :entity="{ kind: 'playlist', id: p.id }">
            <ListRow :data-testid="`playlist-row-${p.id}`" :selected="rt.isSelected('playlist', p.id)" draggable="true" title="Double-click to open in the playlist editor"
              @click="click($event, { kind: 'playlist', id: p.id })" @dblclick="openPlaylist(p.id)" @dragstart="dragPlaylist($event, p)">
              <Thumb kind="playlist" class="bg-node-playlist-subtle" />
              <div class="min-w-0 flex-1">
                <div class="flex text-md font-strong"><InlineName :entity="{ kind: 'playlist', id: p.id }" :name="p.name" /></div>
                <div class="text-sm text-fg-muted mt-0.5">{{ p.items.length }} item{{ p.items.length === 1 ? '' : 's' }}</div>
              </div>
              <span class="text-sm text-fg-muted tabular">{{ fmtTime(sourceDuration(pj.doc, { kind: 'playlist', id: p.id })) }}</span>
            </ListRow>
          </EntityMenu>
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
        <SyncBadge state="transcoding" :label="j.state === 'running' ? `Converting ${Math.round(j.progress * 100)} %` : 'Waiting to convert'" />
      </ListRow>
    </div>

    <EmptyState v-if="!pj.doc.assets.length && !jobs.length" title="No media yet" hint="Drop video, audio or image files here, or click Upload.">
      <template #icon><FileUp :size="20" class="text-fg-muted mb-1" /></template>
    </EmptyState>
    <EmptyState v-else-if="q && !assets.length && !playlists.length && !jobs.length" :title="`Nothing matches “${q}”`" hint="Check the spelling or clear the search.">
      <Button class="mt-2" @click="q = ''">Clear search</Button>
    </EmptyState>

    <!-- OS file drop overlay (UC1) -->
    <div v-if="filesOver" class="pointer-events-none absolute inset-1 z-10 flex flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-accent bg-accent-subtle" data-testid="asset-drop-overlay">
      <FileUp :size="22" class="text-accent" />
      <span class="text-lg font-strong text-accent">Drop to upload</span>
      <span class="text-sm text-fg-muted">{{ over ? `into ${pj.doc.folders.find((f) => f.id === over)?.name}` : 'to the top level – or drop on a folder' }}</span>
    </div>

    <template #footer>
      <IconButton title="Collapse all folders" @click="setAll(true)"><ChevronsDownUp :size="12" /></IconButton>
      <IconButton title="Expand all folders" @click="setAll(false)"><ChevronsUpDown :size="12" /></IconButton>
      <span class="ml-auto">{{ pj.doc.assets.length }} assets · {{ pj.doc.playlists.length }} playlists</span>
    </template>
  </Pane>
</template>
