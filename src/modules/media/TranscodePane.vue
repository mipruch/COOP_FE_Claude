<script setup lang="ts">
// Transcode (Figma 136:4918): output preset, watch folder (simulated), running / queued / completed jobs.
import { computed, ref } from 'vue'
import { X, RotateCcw, Trash2, FolderDown, CircleCheck, TriangleAlert } from 'lucide-vue-next'
import type { TranscodeJob } from '@/core/model'
import { versionUrl } from '@/core/media'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { reveal } from '@/shell/dock'
import Pane from '@/ui/Pane.vue'
import SectionTitle from '@/ui/SectionTitle.vue'
import Select from '@/ui/Select.vue'
import Toggle from '@/ui/Toggle.vue'
import Button from '@/ui/Button.vue'
import IconButton from '@/ui/IconButton.vue'
import ProgressBar from '@/ui/ProgressBar.vue'
import Thumb from '@/ui/Thumb.vue'
import { ACCEPT, jobNotes, uploadFiles } from './ingest'

const pj = useProject()
const rt = useRuntime()
const PRESETS = ['HAP Q · 25 fps', 'HAP Q · source resolution · 25 fps', 'HAP · 1920×1080', 'HAP Alpha · source resolution', 'H.264 · 1920×1080 (preview)']
const presetOpts = computed(() => [...new Set([pj.doc.transcode.preset, ...PRESETS])].map((p) => ({ value: p, label: p })))
const prefs = computed(() => pj.doc.transcode)
function setPref<K extends keyof typeof pj.doc.transcode>(k: K, v: (typeof pj.doc.transcode)[K]) {
  pj.commit(`Transcode: ${String(k)}`, (d) => { d.transcode[k] = v })
}

const running = computed(() => rt.transcode.filter((j) => j.state === 'running'))
const queued = computed(() => rt.transcode.filter((j) => j.state === 'queued'))
const completed = computed(() => rt.transcode.filter((j) => j.state === 'done' || j.state === 'failed'))
const eta = computed(() => Math.round([...running.value, ...queued.value].reduce((s, j) => s + j.etaSec, 0) / 60))
const left = (s: number) => (s >= 60 ? `${Math.round(s / 60)} min left` : `${Math.max(1, Math.round(s))} s left`)

function cancel(j: TranscodeJob) {
  j.state = 'failed'
  jobNotes.set(j.id, 'Cancelled')
  rt.toast({ kind: 'info', title: `Cancelled ${j.fileName}`, action: { label: 'Retry', run: () => retry(j) } })
}
function retry(j: TranscodeJob) { j.state = 'queued'; j.progress = 0; j.etaSec = Math.max(6, j.etaSec || 20); jobNotes.delete(j.id) }
function clearDone() { rt.transcode = rt.transcode.filter((j) => j.state !== 'done' && j.state !== 'failed') }
function open(j: TranscodeJob) { if (j.assetId) reveal({ kind: 'asset', id: j.assetId }) }

// watch folder simulation: "a file lands on the share" → picked up as if copied there
const watchInput = ref<HTMLInputElement>()
async function onWatchDrop() {
  const files = [...(watchInput.value?.files ?? [])]
  if (watchInput.value) watchInput.value.value = ''
  if (!files.length) return
  rt.toast({ kind: 'info', title: `New file in ${prefs.value.watchPath}`, body: files.map((f) => f.name).join(', '), timeout: 2500 })
  await uploadFiles(files, { folderId: pj.doc.folders.find((f) => f.scope === 'assets')?.id ?? null, watchFolder: true })
}
</script>

<template>
  <Pane padded data-testid="transcode-pane">
    <SectionTitle title="Output preset" />
    <div class="flex items-center gap-2 py-1">
      <span class="w-14 shrink-0 text-sm text-fg-muted">Preset</span>
      <Select :model-value="prefs.preset" :options="presetOpts" testid="transcode-preset" @update:model-value="(v) => setPref('preset', v)" />
    </div>
    <div class="flex items-center gap-2 py-1">
      <div class="min-w-0 flex-1"><div class="text-md">Watch folder</div><div class="truncate text-sm text-fg-muted">{{ prefs.watchPath }}</div></div>
      <Toggle :model-value="prefs.watchFolder" label="Watch folder" @update:model-value="(v) => setPref('watchFolder', v)" />
    </div>
    <div class="flex items-center gap-2 py-1">
      <div class="min-w-0 flex-1"><div class="text-md">Replace previous version</div><div class="text-sm text-fg-muted">Warns if the new file has a different duration</div></div>
      <Toggle :model-value="prefs.replacePrevious" label="Replace previous version" @update:model-value="(v) => setPref('replacePrevious', v)" />
    </div>
    <Button class="mt-1 w-full" :disabled="!prefs.watchFolder" data-testid="watch-simulate" title="Pretend a file was copied into the watch folder" @click="watchInput?.click()">
      <FolderDown :size="12" />Simulate watch-folder drop…
    </Button>
    <input ref="watchInput" type="file" multiple :accept="ACCEPT" class="hidden" data-testid="watch-file-input" @change="onWatchDrop" />

    <SectionTitle :title="`Running · ${running.length}`" />
    <div v-for="j in running" :key="j.id" :data-testid="`transcode-job-${j.id}`" class="group rounded-sm bg-surface p-2">
      <div class="flex items-center gap-2">
        <Thumb :url="versionUrl(j.pending?.version)" :kind="j.pending?.kind ?? 'video'" />
        <div class="min-w-0 flex-1"><div class="truncate text-md font-strong">{{ j.fileName }}</div><div class="truncate text-sm text-fg-muted">{{ j.from }} → {{ j.to }}</div></div>
        <span class="shrink-0 text-sm font-strong text-accent tabular">{{ Math.round(j.progress * 100) }} % · {{ left(j.etaSec) }}</span>
        <IconButton title="Cancel" :size="20" class="opacity-0 group-hover:opacity-100" @click="cancel(j)"><X :size="12" /></IconButton>
      </div>
      <ProgressBar :value="j.progress" class="mt-2" />
    </div>
    <div v-if="!running.length" class="py-1 text-sm text-fg-muted">Nothing is converting. Files that can't be played directly are converted here automatically.</div>

    <template v-if="queued.length">
      <SectionTitle :title="`Queued · ${queued.length}`" />
      <div v-for="j in queued" :key="j.id" :data-testid="`transcode-job-${j.id}`" class="group flex items-center gap-2 rounded-sm px-2 py-1.5 hover:bg-hover">
        <Thumb :url="versionUrl(j.pending?.version)" :kind="j.pending?.kind ?? 'video'" />
        <div class="min-w-0 flex-1"><div class="truncate text-md font-strong">{{ j.fileName }}</div><div class="truncate text-sm text-fg-muted">{{ j.from }} → {{ j.to }}</div></div>
        <span class="text-sm text-fg-muted group-hover:hidden">Queued</span>
        <IconButton title="Remove from queue" :size="20" class="hidden group-hover:inline-flex" @click="cancel(j)"><X :size="12" /></IconButton>
      </div>
    </template>

    <template v-if="completed.length">
      <SectionTitle :title="`Completed · ${completed.length}`" />
      <div v-for="j in completed" :key="j.id" :data-testid="`transcode-job-${j.id}`" class="group rounded-sm px-2 py-1.5 hover:bg-hover" @dblclick="open(j)">
        <div class="flex items-center gap-2">
          <Thumb :url="versionUrl(j.pending?.version)" :kind="j.pending?.kind ?? 'video'" />
          <div class="min-w-0 flex-1"><div class="truncate text-md font-strong">{{ j.fileName }}</div><div class="truncate text-sm text-fg-muted">{{ j.from }} → {{ j.to }}</div></div>
          <span v-if="j.state === 'done'" class="text-sm font-strong text-success">Done</span>
          <template v-else>
            <span class="text-sm font-strong text-danger group-hover:hidden">Failed</span>
            <Button class="hidden group-hover:inline-flex" @click="retry(j)"><RotateCcw :size="10" />Retry</Button>
          </template>
        </div>
        <div v-if="jobNotes.get(j.id)" :class="['mt-1 flex items-center gap-1 text-sm', j.state === 'done' ? 'text-fg-muted' : 'text-danger']">
          <CircleCheck v-if="j.state === 'done'" :size="10" class="text-success" /><TriangleAlert v-else :size="10" />
          <span class="truncate">{{ jobNotes.get(j.id) }}</span>
          <button v-if="j.assetId && j.state === 'done'" class="ml-auto text-accent hover:underline" @click="open(j)">Show</button>
        </div>
      </div>
    </template>

    <template #footer>
      <IconButton title="Clear completed" :disabled="!completed.length" @click="clearDone"><Trash2 :size="12" /></IconButton>
      <span class="ml-auto">{{ running.length }} running · {{ queued.length }} queued<template v-if="running.length || queued.length"> · ETA {{ Math.max(1, eta) }} min</template></span>
    </template>
  </Pane>
</template>
