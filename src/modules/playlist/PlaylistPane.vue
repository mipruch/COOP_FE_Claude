<script setup lang="ts">
// Playlist editor (Figma 78:1357) – UC3 (where it plays + pre-flight), UC4 (order of items).
import { computed, ref } from 'vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { GripVertical, Pause, Play, Plus, Repeat, SkipBack, SkipForward, Square, Trash2, TriangleAlert, ListVideo, HardDriveUpload } from 'lucide-vue-next'
import type { EntityRef, Id, PlaylistItem, Scaling, SourceRef } from '@/core/model'
import { assetsOf, byId, fmtTime, resolveSignal, wouldCycle } from '@/core/resolve'
import { regionsFedBy, setFeed, sourceName } from '@/core/entities'
import { assetUrl } from '@/core/media'
import { dragging, hasFiles, readDrop, startDrag } from '@/core/dnd'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { reveal } from '@/shell/dock'
import Pane from '@/ui/Pane.vue'
import TypeTag from '@/ui/TypeTag.vue'
import InlineName from '@/ui/InlineName.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import Select from '@/ui/Select.vue'
import Segment from '@/ui/Segment.vue'
import IconButton from '@/ui/IconButton.vue'
import Button from '@/ui/Button.vue'
import ProgressBar from '@/ui/ProgressBar.vue'
import ListRow from '@/ui/ListRow.vue'
import Thumb from '@/ui/Thumb.vue'
import EntityMenu from '@/ui/EntityMenu.vue'
import EmptyState from '@/ui/EmptyState.vue'
import Pill from '@/ui/Pill.vue'
import { assetMeta } from '@/modules/media/format'
import { insertSources, itemStarts, moveItems } from './ops'
import { currentIndex, openPlaylist, seekItem } from './index'

const pj = useProject()
const rt = useRuntime()
const p = computed(() => byId(pj.doc.playlists, rt.openPlaylist))
const pid = computed(() => p.value?.id ?? '')
const src = computed<SourceRef>(() => ({ kind: 'playlist', id: pid.value }))
const timing = computed(() => (p.value ? itemStarts(pj.doc, p.value) : { starts: [], durs: [], total: 0 }))
const st = computed(() => rt.playState(`playlist:${pid.value}`))
const idx = computed(() => (p.value ? currentIndex(pid.value) : -1))
const t = computed(() => {
  const total = timing.value.total
  if (!total) return 0
  return p.value?.loop ? ((st.value.time % total) + total) % total : Math.min(st.value.time, total)
})
const local = computed(() => t.value - (timing.value.starts[idx.value] ?? 0))

// ----- transport -----
function toggle() { runCommand('playlist.play') }
function scrub(e: Event) { st.value.time = Number((e.target as HTMLInputElement).value) }
function toggleLoop() { runCommand('playlist.loop') }

// ----- output (UC3) -----
const fed = computed(() => (pid.value ? regionsFedBy(pj.doc, src.value) : []))
const refOf = (id: Id): { kind: 'region' | 'group'; id: Id } => ({ kind: byId(pj.doc.groups, id) ? 'group' : 'region', id })
const targetOpts = computed(() => [
  { value: 'none', label: 'Not playing anywhere' },
  ...pj.doc.regions.map((r) => ({ value: `region:${r.id}`, label: r.name, group: 'Regions' })),
  ...pj.doc.groups.map((g) => ({ value: `group:${g.id}`, label: `${g.name} (${g.regionIds.length} regions)`, group: 'Region groups' })),
])
const target = computed(() => (fed.value[0] ? `${refOf(fed.value[0]).kind}:${fed.value[0]}` : 'none'))
const targetEnt = computed(() => { const r = fed.value[0] && refOf(fed.value[0]); return r ? (r.kind === 'group' ? byId(pj.doc.groups, r.id) : byId(pj.doc.regions, r.id)) : undefined })
function setTarget(sel: string) {
  if (!p.value || sel === target.value) return
  const v = sel === 'none' ? '' : sel
  const [kind, id] = v.split(':') as ['region' | 'group', Id]
  const name = v ? (kind === 'group' ? byId(pj.doc.groups, id) : byId(pj.doc.regions, id))?.name : ''
  let replaced: string[] = []
  pj.commit(v ? `Play ${p.value.name} on ${name}` : `Stop ${p.value.name} on its regions`, (d) => {
    for (const old of regionsFedBy(d, src.value)) setFeed(d, { kind: byId(d.groups, old) ? 'group' : 'region', id: old }, null)
    if (v) replaced = setFeed(d, { kind, id }, src.value).replaced
  })
  if (v) rt.toast({
    kind: 'success', title: `${p.value.name} now plays on ${name}`,
    body: [replaced.length && `Replaced: ${replaced.join(', ')}`, pj.mode === 'preview' && 'Prepared in Preview – Take to Live to show it.'].filter(Boolean).join(' · ') || undefined,
    action: { label: 'Undo', run: () => pj.undo() },
  })
}
const scaling = computed<Scaling>({
  get: () => targetEnt.value?.scaling ?? 'fit',
  set: (s) => { const e = targetEnt.value; if (e) pj.commit(`Scaling ${s}`, (d) => { const x = byId(d.groups, e.id) ?? byId(d.regions, e.id); if (x) x.scaling = s }) },
})
const liveOn = computed(() => {
  const sig = resolveSignal(pj.liveDoc, rt.pcStatus)
  const live = regionsFedBy(pj.liveDoc, src.value)
  return fed.value.map((id) => {
    const regionIds = byId(pj.doc.groups, id)?.regionIds ?? [id]
    return { id, name: (byId(pj.doc.groups, id) ?? byId(pj.doc.regions, id))?.name ?? id, live: live.includes(id) && regionIds.some((r) => sig.regions[r]?.live) }
  })
})

/** pre-flight (UF3): are the target PCs online and do they have every file? */
const preflight = computed(() => {
  if (!p.value) return []
  const regionIds = fed.value.flatMap((id) => byId(pj.doc.groups, id)?.regionIds ?? [id])
  const pcs = [...new Set(pj.doc.mappings.filter((m) => regionIds.includes(m.regionId)).map((m) => m.pcId))]
  const assets = [...assetsOf(pj.doc, src.value)].filter((a) => byId(pj.doc.assets, a))
  const out: { pcId: Id; tone: 'danger' | 'warning' | 'accent'; text: string }[] = []
  for (const pc of pcs) {
    const name = byId(pj.doc.pcs, pc)?.name ?? pc
    const regions = pj.doc.mappings.filter((m) => m.pcId === pc && regionIds.includes(m.regionId)).map((m) => byId(pj.doc.regions, m.regionId)?.name).join(', ')
    const s = rt.pcStatus(pc)
    if (s === 'offline' || s === 'booting') { out.push({ pcId: pc, tone: 'danger', text: `${name} is ${s === 'offline' ? 'offline' : 'restarting'} – ${regions} won’t show this playlist.` }); continue }
    const missing = assets.filter((a) => { const e = rt.distribution[a]?.[pc]; return !e || e.state === 'missing' })
    const copying = assets.filter((a) => { const e = rt.distribution[a]?.[pc]; return e && (e.state === 'distributing' || e.state === 'queued') })
    if (missing.length) out.push({ pcId: pc, tone: 'warning', text: `${missing.length} file${missing.length > 1 ? 's are' : ' is'} missing on ${name} (${missing.map((a) => byId(pj.doc.assets, a)?.name).join(', ')}).` })
    else if (copying.length) out.push({ pcId: pc, tone: 'accent', text: `Still copying ${copying.length} file${copying.length > 1 ? 's' : ''} to ${name}.` })
  }
  return out
})

// ----- items -----
const itemRef = (it: PlaylistItem): EntityRef => ({ kind: 'playlistItem', id: it.id, parentId: pid.value })
function kindOf(s: SourceRef) {
  if (s.kind !== 'asset') return s.kind
  return byId(pj.doc.assets, s.id)?.kind ?? 'missing'
}
function meta(it: PlaylistItem) {
  if (it.source.kind === 'playlist') return `Playlist · ${byId(pj.doc.playlists, it.source.id)?.items.length ?? 0} items`
  if (it.source.kind === 'timeline') return 'Timeline'
  const a = byId(pj.doc.assets, it.source.id)
  return a ? `${assetMeta(a)}${it.hold != null ? ` · hold ${it.hold} s` : ''}` : 'Missing source – deleted from the library'
}
let anchor: Id | null = null
function click(e: MouseEvent, it: PlaylistItem) {
  const items = p.value!.items
  if (e.shiftKey && anchor) {
    const [i, j] = [items.findIndex((x) => x.id === anchor), items.findIndex((x) => x.id === it.id)].sort((x, y) => x - y)
    if (i >= 0) { rt.select(null); for (const x of items.slice(i, j + 1)) if (x.id !== it.id) rt.select(itemRef(x), 'add'); rt.select(itemRef(it), 'add'); return }
  }
  rt.select(itemRef(it), e.metaKey || e.ctrlKey ? 'toggle' : 'replace')
  anchor = it.id
}
function dblclick(i: number) { seekItem(pid.value, i) }

// drag & drop: reorder, insert sources, upload files
const dropAt = ref<number | null>(null)
function dragItem(e: DragEvent, it: PlaylistItem) {
  const refs = rt.isSelected('playlistItem', it.id) ? rt.selection.filter((s) => s.kind === 'playlistItem' && s.parentId === pid.value) : [itemRef(it)]
  startDrag(e, { type: 'source', source: it.source, refs }, sourceName(pj.doc, it.source))
}
function accepts(e: DragEvent) { return hasFiles(e) || dragging.value?.type === 'source' || !!dragging.value?.refs?.some((r) => r.kind === 'playlistItem') }
function onOver(e: DragEvent, i?: number) {
  if (!p.value || !accepts(e)) return
  e.preventDefault()
  e.stopPropagation()
  if (i == null) { dropAt.value = p.value.items.length; return }
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  dropAt.value = e.clientY > r.top + r.height / 2 ? i + 1 : i
}
function onLeave(e: DragEvent) { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dropAt.value = null }
function onDrop(e: DragEvent) {
  if (!p.value) return
  e.preventDefault()
  e.stopPropagation()
  const at = dropAt.value ?? p.value.items.length
  dropAt.value = null
  const pl = p.value
  const files = [...(e.dataTransfer?.files ?? [])]
  if (files.length) {
    return void runCommand('media.upload', null, { files, done: (ids: Id[]) => ids.length && insert(ids.map((id) => ({ kind: 'asset' as const, id })), at) })
  }
  const d = readDrop(e)
  if (!d) return
  const refs = d.refs ?? []
  const own = refs.filter((r) => r.kind === 'playlistItem' && r.parentId === pl.id).map((r) => r.id)
  if (own.length) return void pj.commit(`Reorder ${pl.name}`, (doc) => moveItems(byId(doc.playlists, pl.id)!, own, at))
  const otherItems = refs.filter((r) => r.kind === 'playlistItem').map((r) => byId(pj.doc.playlists, r.parentId ?? '')?.items.find((i) => i.id === r.id)).filter(Boolean) as PlaylistItem[]
  if (otherItems.length) return insert(otherItems.map(({ id: _id, ...rest }) => rest), at)
  if (d.type !== 'source') return
  const sources = refs.filter((r) => ['asset', 'playlist', 'timeline'].includes(r.kind)).map((r) => ({ kind: r.kind as SourceRef['kind'], id: r.id }))
  insert(sources.length ? sources : [d.source], at)
}
function insert(sources: (SourceRef | Omit<PlaylistItem, 'id'>)[], at: number) {
  const pl = p.value!
  let r = { added: [] as Id[], skipped: [] as SourceRef[] }
  // nothing insertable → no commit, so a refused drop leaves no empty undo step
  if (sources.every((s) => wouldCycle(pj.doc, pl.id, 'source' in s ? s.source : s))) r.skipped = sources.map((s) => ('source' in s ? s.source : s))
  else pj.commit(`Add to ${pl.name}`, (d) => { r = insertSources(d, pl.id, sources, at) })
  if (r.skipped.length) rt.toast({ kind: 'warning', title: `Can’t put ${sourceName(pj.doc, r.skipped[0])} inside ${pl.name}`, body: r.skipped[0].id === pl.id ? 'A playlist can’t contain itself.' : `${sourceName(pj.doc, r.skipped[0])} already contains ${pl.name}, so this would loop forever.` })
  if (r.added.length) { rt.select(null); for (const id of r.added) rt.select({ kind: 'playlistItem', id, parentId: pl.id }, 'add') }
}
function removeSelected() {
  const sel = rt.selection.find((s) => s.kind === 'playlistItem' && s.parentId === pid.value)
  if (sel) runCommand('entity.delete', sel)
}
const addable = computed(() => [
  ...pj.doc.assets.map((a) => ({ src: { kind: 'asset' as const, id: a.id }, name: a.name, group: 'Media' })),
  ...pj.doc.playlists.map((x) => ({ src: { kind: 'playlist' as const, id: x.id }, name: x.name, group: 'Playlists' })),
  ...pj.doc.timelines.map((x) => ({ src: { kind: 'timeline' as const, id: x.id }, name: x.name, group: 'Timelines' })),
].filter((o) => !wouldCycle(pj.doc, pid.value, o.src))) // only what can go in (no direct or indirect loops)
</script>

<template>
  <Pane v-if="p" padded data-testid="playlist-pane" @dragover="onOver($event)" @dragleave="onLeave" @drop="onDrop">
    <div class="pt-1"><TypeTag kind="playlist" /></div>
    <div class="mt-1.5 flex text-lg font-strong"><InlineName :entity="{ kind: 'playlist', id: p.id }" :name="p.name" /></div>
    <div class="mt-1 text-sm text-fg-muted">{{ p.items.length }} item{{ p.items.length === 1 ? '' : 's' }} · {{ fmtTime(timing.total) }}</div>

    <!-- transport -->
    <div class="mt-2 rounded-md border border-muted bg-surface p-2.5">
      <div class="truncate text-sm">{{ idx >= 0 ? `${idx + 1} / ${p.items.length} · ${sourceName(pj.doc, p.items[idx].source)}` : 'Empty playlist' }}</div>
      <div class="mt-1.5 flex items-center gap-2 text-sm tabular">
        <span>{{ fmtTime(t) }}</span>
        <input type="range" min="0" :max="timing.total || 1" step="0.1" :value="t" class="h-1 flex-1 accent-[var(--color-accent)]" aria-label="Playlist position" @input="scrub" />
        <span class="text-fg-muted">{{ fmtTime(timing.total) }}</span>
      </div>
      <div class="mt-2 flex items-center gap-1.5">
        <IconButton title="Previous item" @click="seekItem(p.id, idx - 1)"><SkipBack :size="14" /></IconButton>
        <button type="button" data-testid="playlist-play" :title="st.playing ? 'Pause (Space)' : 'Play (Space)'" :aria-pressed="st.playing" :disabled="!p.items.length"
          class="flex size-8 items-center justify-center rounded-full bg-accent text-white hover:bg-accent/85 disabled:opacity-40" @click="toggle">
          <component :is="st.playing ? Pause : Play" :size="16" fill="currentColor" />
        </button>
        <IconButton title="Next item" @click="seekItem(p.id, idx + 1)"><SkipForward :size="14" /></IconButton>
        <IconButton title="Stop" @click="runCommand('playlist.stop')"><Square :size="12" /></IconButton>
        <span class="ml-auto text-sm text-fg-muted">Loop</span>
        <IconButton title="Loop (L)" bordered :active="p.loop" data-testid="playlist-loop" @click="toggleLoop"><Repeat :size="14" /></IconButton>
      </div>
    </div>

    <!-- output -->
    <SectionTitle title="Output" />
    <div class="flex items-center gap-2 py-1">
      <span class="w-14 shrink-0 text-sm text-fg-muted">Target</span>
      <Select :model-value="target" :options="targetOpts" testid="playlist-target" placeholder="Choose a region…" @update:model-value="setTarget" />
    </div>
    <div class="flex items-center gap-2 py-1">
      <span class="w-14 shrink-0 text-sm text-fg-muted">Scaling</span>
      <Segment v-model="scaling" stretch variant="plain" class="flex-1" :class="!targetEnt && 'pointer-events-none opacity-40'"
        :options="[{ value: 'fit', label: 'Fit' }, { value: 'fill', label: 'Fill' }, { value: 'stretch', label: 'Stretch' }, { value: 'original', label: 'Original' }]" />
    </div>
    <div v-if="liveOn.length" class="flex flex-wrap items-center gap-1.5 py-1 text-sm text-fg-muted" data-testid="playlist-plays-on">
      Plays on
      <Pill v-for="r in liveOn" :key="r.id" :tone="r.live ? 'danger' : 'muted'" :dot="r.live">{{ r.name }}{{ r.live ? ' · LIVE' : pj.mode === 'preview' ? ' · in Preview' : '' }}</Pill>
    </div>
    <div v-else class="py-1 text-sm text-fg-muted">Choose a target to show this playlist on a screen.</div>
    <div v-for="w in preflight" :key="w.pcId + w.text" data-testid="playlist-preflight"
      :class="['mt-1 flex items-start gap-2 rounded-sm px-2 py-1.5 text-sm', w.tone === 'danger' ? 'bg-danger-subtle text-danger' : w.tone === 'warning' ? 'bg-warning-subtle text-warning' : 'bg-accent-subtle text-accent']">
      <component :is="w.tone === 'accent' ? HardDriveUpload : TriangleAlert" :size="12" class="mt-px shrink-0" />
      <span class="flex-1 text-fg">{{ w.text }}</span>
      <button class="shrink-0 font-strong hover:underline" @click="reveal({ kind: 'pc', id: w.pcId })">Show PC</button>
    </div>

    <!-- items -->
    <SectionTitle title="Items" />
    <div role="listbox" aria-label="Playlist items" class="flex flex-col gap-0.5">
      <EntityMenu v-for="(it, i) in p.items" :key="it.id" :entity="itemRef(it)">
        <ListRow :data-testid="`playlist-item-${it.id}`" :data-playing="i === idx || undefined" :selected="rt.isSelected('playlistItem', it.id)" :playing="i === idx && !rt.isSelected('playlistItem', it.id)"
          class="group flex-wrap py-1" :class="[dropAt === i && 'shadow-[inset_0_2px_0_var(--color-accent)]', dropAt === i + 1 && i === p.items.length - 1 && 'shadow-[inset_0_-2px_0_var(--color-accent)]']"
          draggable="true" title="Drag to reorder · double-click to jump here"
          @click="click($event, it)" @dblclick="dblclick(i)" @dragstart="dragItem($event, it)" @dragover="onOver($event, i)">
          <span class="relative w-4 shrink-0 text-center text-sm text-fg-muted">
            <span class="group-hover:invisible" :class="(i === idx || rt.isSelected('playlistItem', it.id)) && 'invisible'">{{ i + 1 }}</span>
            <GripVertical :size="12" class="absolute inset-0 m-auto hidden cursor-grab group-hover:block" :class="(i === idx || rt.isSelected('playlistItem', it.id)) && '!block'" />
          </span>
          <Thumb :url="it.source.kind === 'asset' ? assetUrl(byId(pj.doc.assets, it.source.id)) : undefined" :kind="kindOf(it.source)" />
          <div class="min-w-0 flex-1">
            <div :class="['truncate text-md font-strong', i === idx && 'text-accent', kindOf(it.source) === 'missing' && 'text-danger']">{{ sourceName(pj.doc, it.source) }}</div>
            <div class="truncate text-sm text-fg-muted mt-0.5">{{ meta(it) }}</div>
          </div>
          <button v-if="kindOf(it.source) === 'image'" class="text-sm tabular text-fg-muted hover:text-fg hover:underline" title="Change how long the image is shown" @click.stop="runCommand('playlist.setHold', itemRef(it))">{{ fmtTime(timing.durs[i]) }}</button>
          <span v-else class="text-sm tabular" :class="i === idx ? 'text-fg' : 'text-fg-muted'">{{ fmtTime(timing.durs[i]) }}</span>
          <div v-if="i === idx" class="flex w-full items-center gap-2 pb-1 pl-6 text-sm tabular">
            <component :is="st.playing ? Play : Pause" :size="10" class="text-accent" fill="currentColor" />
            <span>{{ fmtTime(local) }}</span>
            <ProgressBar :value="timing.durs[i] ? local / timing.durs[i] : 0" class="flex-1" />
            <span class="text-fg-muted">-{{ fmtTime(timing.durs[i] - local) }}</span>
          </div>
        </ListRow>
      </EntityMenu>
      <div v-if="!p.items.length" :class="['rounded-md border border-dashed px-3 py-6 text-center text-sm', dropAt != null ? 'border-accent bg-accent-subtle text-accent' : 'border-muted text-fg-muted']">
        Drag media, playlists or timelines here from the Asset Browser.
      </div>
      <div v-else-if="dropAt === p.items.length" class="h-0.5 rounded-full bg-accent" />
    </div>

    <template #footer>
      <DropdownMenuRoot>
        <DropdownMenuTrigger as-child><IconButton title="Add item" data-testid="playlist-add"><Plus :size="12" /></IconButton></DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent side="top" :side-offset="4" class="z-[150] max-h-80 min-w-56 overflow-auto rounded-md border border-muted bg-surface p-1 text-md shadow-2xl">
            <template v-for="(a, k) in addable" :key="a.src.kind + a.src.id">
              <DropdownMenuLabel v-if="k === 0 || addable[k - 1].group !== a.group" class="px-2 pt-1.5 pb-1 text-sm text-fg-muted">{{ a.group }}</DropdownMenuLabel>
              <DropdownMenuItem class="menu-item" @select="insert([a.src], p.items.length)">{{ a.name }}</DropdownMenuItem>
            </template>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
      <IconButton title="Remove selected item (⌫)" :disabled="!rt.selection.some((s) => s.kind === 'playlistItem' && s.parentId === p!.id)" @click="removeSelected"><Trash2 :size="12" /></IconButton>
      <span class="ml-auto">{{ p.items.length }} items · Total Duration: {{ fmtTime(timing.total) }}</span>
    </template>
  </Pane>
  <EmptyState v-else title="No playlist open" hint="Pick a playlist to edit it." data-testid="playlist-pane">
    <template #icon><ListVideo :size="20" class="text-fg-muted mb-1" /></template>
    <div class="mt-2 flex flex-col gap-1">
      <Button v-for="x in pj.doc.playlists" :key="x.id" @click="openPlaylist(x.id)">{{ x.name }}</Button>
    </div>
  </EmptyState>
</template>
