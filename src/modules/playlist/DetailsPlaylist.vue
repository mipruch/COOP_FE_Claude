<script setup lang="ts">
// Details of a playlist: summary, where it plays, where it is used, quick open.
import { computed } from 'vue'
import { ListVideo, Film, MonitorPlay } from 'lucide-vue-next'
import { byId, fmtTC, itemDuration, sourceDuration } from '@/core/resolve'
import { regionsFedBy, sourceName } from '@/core/entities'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { reveal } from '@/shell/dock'
import TypeTag from '@/ui/TypeTag.vue'
import InlineName from '@/ui/InlineName.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import Toggle from '@/ui/Toggle.vue'
import Button from '@/ui/Button.vue'
import EmptyState from '@/ui/EmptyState.vue'
import { openPlaylist, PL_FPS } from './index'

const props = defineProps<{ entityId: string }>()
const pj = useProject()
const rt = useRuntime()
const p = computed(() => byId(pj.doc.playlists, props.entityId))
const src = computed(() => ({ kind: 'playlist' as const, id: props.entityId }))
const total = computed(() => sourceDuration(pj.doc, src.value))
const playsOn = computed(() => regionsFedBy(pj.doc, src.value).map((id) => ({ id, kind: byId(pj.doc.groups, id) ? 'group' as const : 'region' as const, name: (byId(pj.doc.groups, id) ?? byId(pj.doc.regions, id))?.name })))
const usedIn = computed(() => [
  ...pj.doc.timelines.filter((t) => t.clips.some((c) => c.source.kind === 'playlist' && c.source.id === props.entityId)).map((t) => ({ kind: 'timeline' as const, id: t.id, name: t.name })),
  ...pj.doc.playlists.filter((x) => x.items.some((i) => i.source.kind === 'playlist' && i.source.id === props.entityId)).map((x) => ({ kind: 'playlist' as const, id: x.id, name: x.name })),
])
const st = computed(() => rt.play[`playlist:${props.entityId}`])
function setLoop(v: boolean) { pj.commit(`${v ? 'Loop' : 'Stop looping'} ${p.value!.name}`, (d) => { byId(d.playlists, props.entityId)!.loop = v }) }
function go(u: { kind: 'timeline' | 'playlist'; id: string }) {
  if (u.kind === 'playlist') return openPlaylist(u.id)
  rt.openTimeline = [u.id]
  reveal(u, { panel: 'timeline', workspace: 'timeline' })
}
</script>

<template>
  <div v-if="p" class="flex flex-col gap-1 p-2" data-testid="playlist-details">
    <div><TypeTag kind="playlist" /></div>
    <div class="mt-1 flex text-lg font-strong"><InlineName :entity="{ kind: 'playlist', id: p.id }" :name="p.name" /></div>
    <div class="text-sm text-fg-muted">{{ p.items.length }} items · {{ fmtTC(total, PL_FPS) }}</div>
    <Button size="md" variant="accent" class="mt-2 self-start" data-testid="playlist-open" @click="openPlaylist(p.id)"><ListVideo :size="12" />Open in Playlist editor</Button>

    <SectionTitle title="Playback" />
    <PropertyRow label="Loop"><Toggle :model-value="p.loop" label="Loop" @update:model-value="setLoop" /></PropertyRow>
    <PropertyRow label="State" :value="st?.playing ? `Playing · ${fmtTC(st.time, PL_FPS)}` : 'Stopped'" />
    <PropertyRow label="Plays on">
      <span v-if="!playsOn.length" class="text-fg-muted">Not on any region</span>
      <button v-for="r in playsOn" :key="r.id" class="mr-2 inline-flex items-center gap-1 hover:underline" @click="reveal({ kind: r.kind, id: r.id })"><MonitorPlay :size="10" />{{ r.name }}</button>
    </PropertyRow>

    <SectionTitle title="Items" />
    <div v-for="(it, i) in p.items" :key="it.id" class="flex items-center gap-2 text-md">
      <span class="w-4 text-sm text-fg-muted">{{ i + 1 }}</span><span class="flex-1 truncate">{{ sourceName(pj.doc, it.source) }}</span>
      <span class="text-sm text-fg-muted tabular">{{ fmtTC(itemDuration(pj.doc, it, [p.id]), PL_FPS) }}</span>
    </div>

    <SectionTitle title="Used in" />
    <button v-for="u in usedIn" :key="u.id" class="flex items-center gap-2 rounded-sm px-2 py-1 text-left text-md hover:bg-hover" @click="go(u)">
      <component :is="u.kind === 'timeline' ? Film : ListVideo" :size="12" class="text-fg-muted" />{{ u.name }}
    </button>
    <div v-if="!usedIn.length" class="text-sm text-fg-muted">Not nested in a timeline or another playlist.</div>
  </div>
  <EmptyState v-else title="Playlist not found" hint="It may have been deleted." />
</template>
