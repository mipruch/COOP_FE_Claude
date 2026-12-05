<script setup lang="ts">
// Shared list body of the PCs and Displays panes: search, status filter chips, folders (rooms)
// with problem badges, multi-select (Shift = range), keyboard navigation, drag & drop into folders.
// Footer: add (PC / display), new folder, delete, collapse / expand all, stats.
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { ChevronsDownUp, ChevronsUpDown, FolderInput, FolderPlus, Plus, Trash2 } from 'lucide-vue-next'
import type { EntityRef, Folder, Id, PCStatus } from '@/core/model'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { dragging, readDrop, startDrag } from '@/core/dnd'
import { registerSelectAll, runCommand } from '@/core/commands'
import SearchField from '@/ui/SearchField.vue'
import FilterChips from '@/ui/FilterChips.vue'
import FolderHeader from '@/ui/FolderHeader.vue'
import ListRow from '@/ui/ListRow.vue'
import EntityMenu from '@/ui/EntityMenu.vue'
import InlineName from '@/ui/InlineName.vue'
import IconButton from '@/ui/IconButton.vue'
import Button from '@/ui/Button.vue'
import { addDisplayHere, addPC, moveToFolder, newFolder, pickFolder } from './index'

export interface TreeItem { id: Id; name: string; folderId: Id | null; status: PCStatus | 'none'; search: string }
type Filter = 'all' | 'online' | 'warning' | 'offline'

const p = defineProps<{ kind: 'pc' | 'display'; scope: 'pcs' | 'displays'; items: TreeItem[]; noun: [string, string]; placeholder: string }>()
defineSlots<{ row(props: { item: TreeItem }): unknown; footer(): unknown }>()
const pj = useProject()
const rt = useRuntime()

const query = ref('')
const filter = ref<Filter>('all')
const bucket = (s: TreeItem['status']): Filter | 'none' => (s === 'booting' ? 'offline' : s)
const counts = computed(() => {
  const c = { all: p.items.length, online: 0, warning: 0, offline: 0 }
  for (const i of p.items) { const b = bucket(i.status); if (b !== 'none' && b !== 'all') c[b]++ }
  return c
})
const chips = computed(() => (['all', 'online', 'warning', 'offline'] as const).map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1), count: counts.value[v] })))
const narrowing = computed(() => !!query.value.trim() || filter.value !== 'all')
const visible = (i: TreeItem) => {
  const q = query.value.trim().toLowerCase()
  return (!q || i.search.toLowerCase().includes(q)) && (filter.value === 'all' || bucket(i.status) === filter.value)
}
const plural = (n: number) => `${n} ${n === 1 ? p.noun[0] : p.noun[1]}`

const folders = computed(() => pj.doc.folders.filter((f) => f.scope === p.scope))
const collapsed = reactive(new Set(pj.doc.folders.filter((f) => f.collapsed).map((f) => f.id)))
const isOpen = (f: Folder) => narrowing.value || !collapsed.has(f.id)
function toggle(f: Folder) { collapsed.has(f.id) ? collapsed.delete(f.id) : collapsed.add(f.id) }

const groups = computed(() => folders.value.map((f) => {
  const all = p.items.filter((i) => i.folderId === f.id)
  const off = all.filter((i) => bucket(i.status) === 'offline').length
  const warn = all.filter((i) => i.status === 'warning').length
  return {
    f, all, items: all.filter(visible),
    alert: off ? `${off} offline` : warn ? `${warn} warning` : undefined, tone: (off ? 'danger' : 'warning') as 'danger' | 'warning',
  }
}).filter((g) => !narrowing.value || g.items.length))
const loose = computed(() => p.items.filter((i) => (!i.folderId || !folders.value.some((f) => f.id === i.folderId)) && visible(i)))

/** flattened visible rows for keyboard navigation */
const rows = computed<EntityRef[]>(() => [
  ...groups.value.flatMap((g) => [{ kind: 'folder' as const, id: g.f.id }, ...(isOpen(g.f) ? g.items.map((i) => ({ kind: p.kind, id: i.id })) : [])]),
  ...loose.value.map((i) => ({ kind: p.kind, id: i.id })),
])

const ref_ = (id: Id): EntityRef => ({ kind: p.kind, id })
/** Shift-click selects the range of same-kind rows between the anchor and the click */
function click(e: MouseEvent, r: EntityRef) { rt.clickSelect(r, e, rows.value.filter((x) => x.kind === r.kind)) }
const selected = computed(() => rt.selection.filter((s) => s.kind === p.kind))
registerSelectAll(p.scope, () => p.items.filter(visible).map((i) => ref_(i.id)))

const list = ref<HTMLElement>()
function scrollTo(r: EntityRef) {
  void nextTick(() => list.value?.querySelector(`[data-key="${r.kind}:${r.id}"]`)?.scrollIntoView({ block: 'nearest' }))
}
watch(() => rt.revealTick, () => { const r = rt.primary; if (r?.kind === p.kind) { const it = p.items.find((i) => i.id === r.id); if (it?.folderId) collapsed.delete(it.folderId); scrollTo(r) } })

function onKey(e: KeyboardEvent) {
  if ((e.target as HTMLElement).tagName === 'INPUT') return
  const cur = rt.primary
  const idx = cur ? rows.value.findIndex((r) => r.kind === cur.kind && r.id === cur.id) : -1
  const folder = cur?.kind === 'folder' ? folders.value.find((f) => f.id === cur.id) : undefined
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const next = rows.value[Math.min(rows.value.length - 1, Math.max(0, idx + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (next) { click({ shiftKey: e.shiftKey, metaKey: false, ctrlKey: false } as MouseEvent, next); scrollTo(next) }
  } else if (e.key === 'Enter' && cur && cur.kind !== 'folder') runCommand('entity.details', cur)
  else if (e.key === 'Enter' && folder) toggle(folder)
  else if (e.key === 'ArrowRight' && folder) collapsed.delete(folder.id)
  else if (e.key === 'ArrowLeft' && folder) collapsed.add(folder.id)
  else if (e.key === 'ArrowLeft' && cur?.kind === p.kind) {
    const fid = p.items.find((i) => i.id === cur.id)?.folderId
    if (fid) { collapsed.add(fid); rt.select({ kind: 'folder', id: fid }) }
  } else return
  e.preventDefault()
  e.stopPropagation()
}

// ---- drag & drop: rows drag {type:'entities'}, folders (and the list root) accept them ----
function drag(e: DragEvent, id: Id) {
  const refs = rt.isSelected(p.kind, id) ? selected.value : [ref_(id)]
  startDrag(e, { type: 'entities', refs }, refs.length > 1 ? `${refs.length} ${p.noun[1]}` : p.items.find((i) => i.id === id)?.name)
}
const dropFolder = ref<string | null>(null) // '' = top level
const accepts = () => dragging.value?.type === 'entities' && dragging.value.refs.every((r) => r.kind === p.kind)
function folderAt(e: DragEvent) { return ((e.target as HTMLElement).closest('[data-folder]') as HTMLElement | null)?.dataset.folder ?? '' }
function over(e: DragEvent) {
  if (!accepts()) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dropFolder.value = folderAt(e)
}
function drop(e: DragEvent) {
  const fid = folderAt(e)
  dropFolder.value = null
  const d = readDrop(e)
  if (d?.type !== 'entities') return
  e.preventDefault()
  const refs = d.refs.filter((r) => r.kind === p.kind)
  if (fid) collapsed.delete(fid)
  moveToFolder(refs, fid || null)
}
/** what Delete removes: the selected rows of this list (items, or folders of this scope) */
const deletable = computed(() => rt.selection.filter((s) => s.kind === p.kind || (s.kind === 'folder' && folders.value.some((f) => f.id === s.id))))
async function add() {
  if (p.kind === 'pc') addPC(); else await addDisplayHere()
  const r = rt.primary
  const fid = r?.kind === p.kind ? (p.kind === 'pc' ? pj.doc.pcs : pj.doc.displays).find((x) => x.id === r.id)?.folderId : null
  if (fid) collapsed.delete(fid)
  if (r) scrollTo(r)
}
const allCollapsed = computed(() => folders.value.every((f) => collapsed.has(f.id)))
function collapseAll() { const c = !allCollapsed.value; for (const f of folders.value) c ? collapsed.add(f.id) : collapsed.delete(f.id) }
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-bg text-fg">
    <div class="flex shrink-0 flex-col gap-2 px-2 pt-1 pb-2">
      <div class="flex items-center gap-1.5">
        <SearchField v-model="query" :placeholder="placeholder" :data-testid="`${scope}-search`" />
      </div>
      <FilterChips v-model="filter" :options="chips" :testid="`${kind}-filter`" />
    </div>

    <div ref="list" role="tree" tabindex="0" class="min-h-0 flex-1 overflow-auto px-2 pb-2 outline-none" :class="dropFolder === '' && 'bg-accent-subtle/40'"
      data-folder="" @keydown="onKey" @dragover="over" @dragleave="dropFolder = null" @drop="drop">
      <div v-for="g in groups" :key="g.f.id" :data-folder="g.f.id" class="mb-0.5">
        <EntityMenu :entity="{ kind: 'folder', id: g.f.id }">
          <div :data-testid="`folder-${g.f.id}`" :data-key="`folder:${g.f.id}`" @click="click($event, { kind: 'folder', id: g.f.id })">
            <FolderHeader :name="g.f.name" :open="isOpen(g.f)" :count="plural(g.all.length)" :alert="g.alert" :alert-tone="g.tone" :color="g.f.color"
              :drop-target="dropFolder === g.f.id" :selected="rt.isSelected('folder', g.f.id)" @toggle="toggle(g.f)">
              <template #name><InlineName :entity="{ kind: 'folder', id: g.f.id }" :name="g.f.name" /></template>
            </FolderHeader>
          </div>
        </EntityMenu>
        <div v-if="isOpen(g.f)" class="ml-3 flex flex-col gap-0.5 py-0.5">
          <EntityMenu v-for="it in g.items" :key="it.id" :entity="ref_(it.id)">
            <ListRow :selected="rt.isSelected(kind, it.id)" :stripe="scope === 'displays' ? g.f.color : undefined" :data-testid="`${kind}-row-${it.id}`"
              :data-key="`${kind}:${it.id}`" draggable="true" @dragstart="drag($event, it.id)" @click="click($event, ref_(it.id))" @dblclick="runCommand('entity.details', ref_(it.id))">
              <slot name="row" :item="it" />
            </ListRow>
          </EntityMenu>
          <div v-if="!g.items.length" class="px-2 py-1 text-sm text-fg-muted">Empty – drag {{ noun[1] }} here</div>
        </div>
      </div>
      <div class="mt-0.5 flex flex-col gap-0.5">
        <EntityMenu v-for="it in loose" :key="it.id" :entity="ref_(it.id)">
          <ListRow :selected="rt.isSelected(kind, it.id)" :data-testid="`${kind}-row-${it.id}`" :data-key="`${kind}:${it.id}`" draggable="true"
            @dragstart="drag($event, it.id)" @click="click($event, ref_(it.id))" @dblclick="runCommand('entity.details', ref_(it.id))">
            <slot name="row" :item="it" />
          </ListRow>
        </EntityMenu>
      </div>
      <div v-if="!rows.length" class="px-2 py-6 text-center text-md text-fg-muted">No {{ noun[1] }} match.
        <button class="ml-1 text-accent hover:underline" @click="query = ''; filter = 'all'">Clear filters</button>
      </div>
    </div>

    <div v-if="selected.length > 1" class="flex shrink-0 items-center gap-2 border-t border-muted bg-accent-subtle px-2 h-8 text-sm" data-testid="bulk-bar">
      <span class="flex-1 font-strong">{{ plural(selected.length) }} selected</span>
      <Button data-testid="bulk-move" @click="pickFolder(scope, selected)"><FolderInput :size="12" />Move to folder…</Button>
    </div>
    <div class="flex shrink-0 items-center gap-1 border-t border-muted px-2 h-8 text-sm text-fg-muted">
      <IconButton :title="kind === 'pc' ? 'Add PC' : 'Add display'" :data-testid="`${scope}-add`" @click="add"><Plus :size="12" /></IconButton>
      <IconButton :title="selected.length ? `New folder with the ${selected.length} selected` : `New folder (${scope === 'pcs' ? 'PCs' : 'rooms'})`" :data-testid="`${scope}-new-folder`" @click="newFolder(scope, selected)"><FolderPlus :size="12" /></IconButton>
      <IconButton :title="deletable.length ? `Delete the ${deletable.length} selected` : 'Select something to delete'" :data-testid="`${scope}-delete`" :disabled="!deletable.length"
        @click="runCommand('entity.delete', deletable[deletable.length - 1])"><Trash2 :size="12" /></IconButton>
      <IconButton :title="allCollapsed ? 'Expand all folders' : 'Collapse all folders'" :data-testid="`${scope}-collapse`" @click="collapseAll"><component :is="allCollapsed ? ChevronsUpDown : ChevronsDownUp" :size="12" /></IconButton>
      <span class="flex-1" />
      <slot name="footer" />
    </div>
  </div>
</template>
