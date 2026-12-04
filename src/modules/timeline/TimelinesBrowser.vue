<script setup lang="ts">
// Timelines & Playlists browser (Figma 78:4183, right column): every sequence with quick
// transport. Rows drag as sources (→ precomp clips, playlist items, region feeds).
import { computed, nextTick, ref, watch } from 'vue'
import { Pause, Play, Plus, Repeat, SkipBack } from 'lucide-vue-next'
import type { EntityRef, Id } from '@/core/model'
import { fmtTime, sourceDuration } from '@/core/resolve'
import { startDrag } from '@/core/dnd'
import { runCommand, shortcutLabel } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import Pane from '@/ui/Pane.vue'
import SearchField from '@/ui/SearchField.vue'
import Button from '@/ui/Button.vue'
import IconButton from '@/ui/IconButton.vue'
import ListRow from '@/ui/ListRow.vue'
import Pill from '@/ui/Pill.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import EntityMenu from '@/ui/EntityMenu.vue'
import InlineName from '@/ui/InlineName.vue'
import EmptyState from '@/ui/EmptyState.vue'
import { openPlaylistById, openTimelineById } from './index'

type Kind = 'timeline' | 'playlist'
const pj = useProject()
const rt = useRuntime()
const q = ref('')
const match = (n: string) => n.toLowerCase().includes(q.value.trim().toLowerCase())
const sections = computed(() => [
  { kind: 'timeline' as Kind, title: 'Timelines', rows: pj.doc.timelines.filter((t) => match(t.name)).map((t) => ({ id: t.id, name: t.name, loop: t.loop })) },
  { kind: 'playlist' as Kind, title: 'Playlists', rows: pj.doc.playlists.filter((p) => match(p.name)).map((p) => ({ id: p.id, name: p.name, loop: p.loop })) },
])
const st = (k: Kind, id: Id) => rt.playState(`${k}:${id}`)
const ref_ = (k: Kind, id: Id): EntityRef => ({ kind: k, id })
function toggle(k: Kind, id: Id) { const s = st(k, id); s.rate = 1; s.playing = !s.playing }
function loop(k: Kind, id: Id, v: boolean) {
  pj.commit(v ? 'Loop' : 'Play once', (d) => { const x = (k === 'timeline' ? d.timelines : d.playlists).find((e) => e.id === id); if (x) x.loop = v })
}
function click(e: MouseEvent, k: Kind, id: Id) { rt.select(ref_(k, id), e.shiftKey ? 'add' : e.metaKey || e.ctrlKey ? 'toggle' : 'replace') }
const open = (k: Kind, id: Id) => (k === 'timeline' ? openTimelineById(id) : openPlaylistById(id))
const isOpen = (k: Kind, id: Id) => (k === 'timeline' ? rt.openTimeline[0] === id : rt.openPlaylist === id)

const list = ref<HTMLElement>()
watch(() => rt.revealTick, async () => {
  const p = rt.primary
  if (p?.kind !== 'timeline' && p?.kind !== 'playlist') return
  await nextTick()
  list.value?.querySelector(`[data-testid="${p.kind}-row-${p.id}"]`)?.scrollIntoView({ block: 'nearest' })
})
</script>

<template>
  <Pane data-testid="timelines-pane">
    <template #toolbar>
      <SearchField v-model="q" placeholder="Search timelines & playlists…" />
      <Button data-testid="timelines-new-timeline" :title="`New timeline (${shortcutLabel('mod+shift+t')})`" @click="runCommand('timeline.new')"><Plus :size="12" />Timeline</Button>
      <Button data-testid="timelines-new-playlist" :title="`New playlist (${shortcutLabel('mod+shift+n')})`" @click="runCommand('playlist.new')"><Plus :size="12" />Playlist</Button>
    </template>
    <div ref="list" class="flex flex-col">
      <template v-for="s in sections" :key="s.kind">
        <SectionTitle :title="`${s.title} · ${s.rows.length}`" />
        <EntityMenu v-for="r in s.rows" :key="r.id" :entity="ref_(s.kind, r.id)">
          <ListRow :data-testid="`${s.kind}-row-${r.id}`" :height="40" :selected="rt.isSelected(s.kind, r.id)" :playing="st(s.kind, r.id).playing"
            draggable="true" :title="`Double-click to open · drag onto a timeline, playlist or region`"
            @dragstart="startDrag($event, { type: 'source', source: { kind: s.kind, id: r.id }, refs: [ref_(s.kind, r.id)] }, r.name)"
            @click="click($event, s.kind, r.id)" @dblclick="open(s.kind, r.id)">
            <Pill square :tone="s.kind === 'timeline' ? 'timeline' : 'playlist'" class="w-4 justify-center">{{ s.kind === 'timeline' ? 'T' : 'P' }}</Pill>
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="flex min-w-0 items-center gap-1.5 text-md">
                <InlineName :entity="ref_(s.kind, r.id)" :name="r.name" />
                <Pill v-if="s.kind === 'timeline' && rt.showTimelineId === r.id" tone="danger" dot title="The show timeline (LIVE pill)">Show</Pill>
                <span v-if="isOpen(s.kind, r.id)" class="text-sm text-fg-muted">· open</span>
              </span>
              <span class="text-sm text-fg-muted tabular">{{ fmtTime(st(s.kind, r.id).time) }} / {{ fmtTime(sourceDuration(pj.doc, { kind: s.kind, id: r.id })) }}</span>
            </div>
            <div class="flex items-center" @click.stop @dblclick.stop>
              <IconButton :size="20" :data-testid="`${s.kind}-play-${r.id}`" :title="st(s.kind, r.id).playing ? 'Pause' : 'Play'" :active="st(s.kind, r.id).playing" @click="toggle(s.kind, r.id)">
                <component :is="st(s.kind, r.id).playing ? Pause : Play" :size="12" class="text-accent" />
              </IconButton>
              <IconButton :size="20" title="Back to start" @click="st(s.kind, r.id).time = 0"><SkipBack :size="12" /></IconButton>
              <IconButton :size="20" :title="r.loop ? 'Looping' : 'Plays once'" :active="r.loop" @click="loop(s.kind, r.id, !r.loop)"><Repeat :size="12" /></IconButton>
            </div>
          </ListRow>
        </EntityMenu>
        <span v-if="!s.rows.length" class="px-2 py-1 text-sm text-fg-muted">{{ q ? 'No match' : `No ${s.title.toLowerCase()} yet` }}</span>
      </template>
      <EmptyState v-if="!pj.doc.timelines.length && !pj.doc.playlists.length" title="Nothing here yet" hint="Create a timeline for layered, timed shows or a playlist for a simple loop." />
    </div>
  </Pane>
</template>
