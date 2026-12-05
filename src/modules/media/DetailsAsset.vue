<script setup lang="ts">
// Details · Video Asset (Figma 78:1371): preview, metadata, versions (UF2 replace / revert),
// distribution per PC (UF1) and "Used in".
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Play, Pause, FileUp, Server, RefreshCw, ListVideo, Film, MonitorPlay } from 'lucide-vue-next'
import type { EntityRef, Id } from '@/core/model'
import { byId, currentVersion, fmtBytes, fmtTC } from '@/core/resolve'
import { assetUrl, waveform } from '@/core/media'
import { acquire } from '@/core/videoPool'
import { runCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { reveal } from '@/shell/dock'
import TypeTag from '@/ui/TypeTag.vue'
import Pill from '@/ui/Pill.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import PropertyRow from '@/ui/PropertyRow.vue'
import Select from '@/ui/Select.vue'
import Button from '@/ui/Button.vue'
import IconButton from '@/ui/IconButton.vue'
import SyncBadge from '@/ui/SyncBadge.vue'
import InlineName from '@/ui/InlineName.vue'
import EmptyState from '@/ui/EmptyState.vue'
import { syncSummary } from './distribution'
import { setVersion } from './ingest'

const props = defineProps<{ entityId: string }>()
const pj = useProject()
const rt = useRuntime()
const a = computed(() => byId(pj.doc.assets, props.entityId))
const v = computed(() => a.value && currentVersion(a.value))
const latest = computed(() => Math.max(0, ...(a.value?.versions.map((x) => x.n) ?? [])))
const url = computed(() => assetUrl(a.value))
const ref_ = computed<EntityRef>(() => ({ kind: 'asset', id: props.entityId }))

// ----- preview (pooled <video>) -----
const host = ref<HTMLDivElement>()
const playing = ref(false)
const time = ref(0)
const dur = computed(() => v.value?.duration || 0)
/** timecodes count frames of the file's own rate (29.97 → 30 frame numbers) */
const fps = computed(() => Math.round(v.value?.fps || 0) || 25)
let el: HTMLVideoElement | null = null
let raf = 0
function mount() {
  el?.pause()
  el?.remove()
  el = null
  if (!host.value || !url.value || a.value?.kind !== 'video') return
  const m = acquire(url.value, 'details')
  if (!(m instanceof HTMLVideoElement)) return
  el = m
  el.className = 'size-full object-contain'
  el.loop = true
  host.value.appendChild(el)
  el.currentTime = Math.min(time.value, dur.value)
}
watch([host, url], mount, { flush: 'post' })
function loop() { if (el) time.value = el.currentTime; raf = requestAnimationFrame(loop) }
raf = requestAnimationFrame(loop)
function toggle() { if (!el) return; playing.value = !playing.value; playing.value ? el.play().catch(() => {}) : el.pause() }
function scrub(e: Event) { const t = Number((e.target as HTMLInputElement).value); time.value = t; if (el) el.currentTime = t }
onBeforeUnmount(() => { cancelAnimationFrame(raf); el?.pause(); el?.remove() })

// ----- versions -----
const versionOpts = computed(() => [...(a.value?.versions ?? [])].reverse().map((x) => ({ value: String(x.n), label: `v${x.n} · ${x.fileName}${x.n === latest.value ? '' : ` · ${new Date(x.addedAt).toLocaleDateString()}`}` })))

// ----- distribution -----
const dist = computed(() => rt.distribution[props.entityId] ?? {})
const pcs = computed(() => Object.entries(dist.value).map(([id, e]) => ({ id, e, pc: byId(pj.doc.pcs, id), st: rt.pcs[id] })))
const synced = computed(() => pcs.value.filter((p) => p.e.state === 'synced').length)
const anyMissing = computed(() => pcs.value.some((p) => p.e.state === 'missing'))
const missingOffline = computed(() => pcs.value.some((p) => p.e.state === 'missing' && p.st?.status !== 'online' && p.st?.status !== 'warning'))
function reason(id: Id) {
  const st = rt.pcs[id]
  if (!st || st.status === 'online' || st.status === 'warning') return dist.value[id]?.pendingWhenOnline ? 'Waiting to copy' : 'Copy failed'
  const min = Math.round((Date.now() - st.lastSeen) / 60000)
  return `PC ${st.status === 'booting' ? 'restarting' : 'offline'}${min > 0 ? ` for ${min < 60 ? `${min} min` : `${Math.round(min / 60)} h`}` : ''}${dist.value[id]?.pendingWhenOnline ? ' · copies when back' : ''}`
}

// ----- used in -----
const usedIn = computed(() => {
  const id = props.entityId
  const out: { ref: EntityRef; name: string; hint: string; icon: unknown; panel?: string }[] = []
  for (const t of pj.doc.timelines) {
    const n = t.clips.filter((c) => c.source.kind === 'asset' && c.source.id === id)
    if (n.length) out.push({ ref: { kind: 'clip', id: n[0].id }, name: t.name, hint: `${n.length} clip${n.length > 1 ? 's' : ''}`, icon: Film })
  }
  for (const p of pj.doc.playlists) {
    const n = p.items.filter((i) => i.source.kind === 'asset' && i.source.id === id)
    if (n.length) out.push({ ref: { kind: 'playlistItem', id: n[0].id, parentId: p.id }, name: p.name, hint: `${n.length} item${n.length > 1 ? 's' : ''}`, icon: ListVideo })
  }
  for (const r of [...pj.doc.regions, ...pj.doc.groups]) {
    if (r.feed?.kind === 'asset' && r.feed.id === id) out.push({ ref: { kind: 'regionIds' in r ? 'group' : 'region', id: r.id }, name: r.name, hint: 'plays directly', icon: MonitorPlay })
  }
  return out
})
function go(u: (typeof usedIn.value)[number]) {
  if (u.ref.kind === 'clip') {
    const t = pj.doc.timelines.find((x) => x.clips.some((c) => c.id === u.ref.id))
    if (t) rt.openTimeline = [t.id]
  }
  if (u.ref.kind === 'playlistItem' && u.ref.parentId) rt.openPlaylist = u.ref.parentId
  reveal(u.ref)
}
</script>

<template>
  <div v-if="a && v" class="flex flex-col gap-1 p-2 pb-4" data-testid="asset-details">
    <div><TypeTag kind="asset" /></div>
    <div class="mt-1 flex items-center gap-2 text-lg font-strong">
      <InlineName :entity="ref_" :name="a.name" />
      <Pill tone="accent" square data-testid="asset-version-pill">v{{ v.n }}{{ v.n === latest ? ' · current' : ` of ${latest}` }}</Pill>
    </div>

    <!-- preview -->
    <div class="relative mt-1 aspect-video w-full overflow-hidden rounded-sm bg-black">
      <div v-if="a.kind === 'video'" ref="host" class="size-full" />
      <img v-else-if="a.kind === 'image'" :src="url" class="size-full object-contain" alt="" />
      <div v-else class="flex size-full items-center gap-px px-3">
        <span v-for="(h, i) in waveform(a.id, 90)" :key="i" class="flex-1 rounded-full" :class="i / 90 <= time / (dur || 1) ? 'bg-accent' : 'bg-fg-muted/50'" :style="{ height: h * 70 + '%' }" />
      </div>
      <div v-if="!url" class="absolute inset-0 flex items-center justify-center text-sm text-fg-muted">No preview</div>
    </div>
    <div v-if="a.kind === 'video'" class="flex items-center gap-2">
      <IconButton :title="playing ? 'Pause preview' : 'Play preview'" data-testid="asset-preview-play" @click="toggle"><component :is="playing ? Pause : Play" :size="12" /></IconButton>
      <input type="range" min="0" :max="dur || 1" step="0.04" :value="time" class="h-1 flex-1 accent-[var(--color-accent)]" aria-label="Scrub preview" @input="scrub" />
      <span class="text-sm text-fg-muted tabular">{{ fmtTC(time, fps) }} / {{ fmtTC(dur, fps) }}</span>
    </div>

    <SectionTitle title="File" />
    <PropertyRow v-if="a.kind !== 'image'" label="Duration" :value="fmtTC(v.duration, fps)" />
    <PropertyRow v-if="v.width" label="Resolution" :value="`${v.width}×${v.height}`" />
    <PropertyRow v-if="v.fps" label="FPS" :value="+v.fps.toFixed(2)" />
    <PropertyRow label="Codec" :value="`${v.codec} · ${v.container}`" />
    <PropertyRow v-if="v.audioChannels" label="Audio" :value="`${v.audioChannels} ch${v.sampleRate ? ` · ${v.sampleRate / 1000} kHz` : ''}`" />
    <PropertyRow label="Size" :value="fmtBytes(v.sizeBytes)" />
    <PropertyRow label="Path"><span :title="v.path">{{ v.path }}</span></PropertyRow>

    <SectionTitle title="Version" />
    <div class="flex items-center gap-2">
      <span class="w-24 shrink-0 text-sm text-fg-muted">Version</span>
      <Select :model-value="String(a.currentVersion)" :options="versionOpts" testid="asset-version-select" @update:model-value="(n) => setVersion(a!.id, Number(n))" />
    </div>
    <div class="mt-1 flex gap-2">
      <Button size="md" data-testid="asset-replace" @click="runCommand('media.replaceVersion', ref_)"><FileUp :size="12" />Replace with new version…</Button>
      <Button v-if="v.n !== latest" size="md" variant="accent" data-testid="asset-latest" @click="setVersion(a.id, latest)">Use latest (v{{ latest }})</Button>
    </div>
    <p class="text-sm text-fg-muted leading-snug">Clips and playlist items reference this asset – the chosen version is used everywhere.</p>

    <SectionTitle :title="`Distribution · ${synced} / ${pcs.length} PCs`" />
    <div v-for="p in pcs" :key="p.id" class="flex items-center gap-2 rounded-sm bg-surface px-2 py-1.5" :data-testid="`asset-dist-${p.id}`">
      <Server :size="12" class="shrink-0 text-fg-muted" />
      <div class="min-w-0 flex-1">
        <button class="truncate text-md font-strong hover:underline" @click="reveal({ kind: 'pc', id: p.id })">{{ p.pc?.name ?? p.id }}</button>
        <div v-if="p.e.state === 'missing'" class="text-sm text-danger">{{ reason(p.id) }}</div>
      </div>
      <SyncBadge :state="p.e.state" :progress="p.e.progress" :label="p.e.state === 'missing' ? 'Missing' : undefined" />
    </div>
    <div v-if="!pcs.length" class="text-sm text-fg-muted">Not needed by any PC yet – it is copied when it is used on a region.</div>
    <Button v-if="anyMissing" size="md" class="mt-1 self-start" data-testid="asset-redistribute" @click="runCommand('media.redistribute', ref_)">
      <RefreshCw :size="12" />{{ missingOffline ? 'Redistribute when online' : 'Redistribute' }}
    </Button>

    <SectionTitle title="Used in" />
    <button v-for="u in usedIn" :key="u.ref.kind + u.ref.id" class="flex items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-hover" @click="go(u)">
      <component :is="u.icon" :size="12" class="text-fg-muted" />
      <span class="flex-1 truncate text-md">{{ u.name }}</span><span class="text-sm text-fg-muted">{{ u.hint }}</span>
    </button>
    <div v-if="!usedIn.length" class="text-sm text-fg-muted">Not used yet. Drag it onto a timeline, a playlist or a region.</div>
  </div>
  <EmptyState v-else title="Asset not found" hint="It may have been deleted." />
</template>
