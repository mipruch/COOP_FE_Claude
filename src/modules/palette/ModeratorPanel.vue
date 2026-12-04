<script setup lang="ts">
// Hidden usability-test moderator panel (⌃⇧D). Floating, draggable, visibly a debug tool.
import { ref } from 'vue'
import { useDraggable } from '@vueuse/core'
import { Bug, Flame, FolderInput, GripHorizontal, Power, PowerOff, RotateCcw, Unplug, X } from 'lucide-vue-next'
import { getCommand } from '@/core/commands'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import StatusBadge from '@/ui/StatusBadge.vue'
import Segment from '@/ui/Segment.vue'
import IconButton from '@/ui/IconButton.vue'
import Button from '@/ui/Button.vue'
import { failDistribution, overheat, SCENARIOS, setPC, simTimeScale, watchFolderDrop } from './moderator'

const pj = useProject()
const rt = useRuntime()
const panel = ref<HTMLElement>()
const handle = ref<HTMLElement>()
const { style } = useDraggable(panel, { handle, initialValue: { x: 12, y: Math.max(12, window.innerHeight - 620) }, preventDefault: true })

const failAsset = ref('a_applause')
const failPc = ref('pc_led')
const dropping = ref(false)
async function drop(name: string, url: string) {
  dropping.value = true
  try { await watchFolderDrop(name, url) } finally { dropping.value = false }
}
const scale = ref(String(simTimeScale.value))
const setScale = (v: string) => { scale.value = v; simTimeScale.value = Number(v) }

// ponytail: every launch starts fresh from seed (no persistence), so a reload IS the exact
// "reset everything" – documents, runtime, simulators, dock layouts – with no second code path.
const reset = () => location.reload()
const sel = 'h-6 min-w-0 flex-1 rounded-sm border border-muted bg-bg px-1 text-sm text-fg outline-none'
</script>

<template>
  <div v-if="rt.moderatorOpen" ref="panel" data-testid="moderator" :style="style"
    class="fixed z-[260] flex w-[300px] flex-col overflow-hidden rounded-md border border-dashed border-warning bg-surface text-fg shadow-2xl"
    role="dialog" aria-label="Test moderator">
    <div ref="handle" class="flex h-7 shrink-0 cursor-move items-center gap-1.5 bg-warning-subtle px-2 text-warning">
      <Bug :size="12" /><span class="text-sm font-strong uppercase tracking-[.08em]">Test moderator</span>
      <span class="text-sm opacity-70">⌃⇧D</span>
      <GripHorizontal :size="12" class="ml-auto opacity-60" />
      <IconButton title="Close" :size="20" @click="rt.moderatorOpen = false"><X :size="12" /></IconButton>
    </div>

    <div class="flex max-h-[min(560px,80vh)] flex-col gap-2 overflow-y-auto p-2 text-sm">
      <section>
        <div class="mb-1 font-strong text-fg-muted uppercase tracking-[.08em]">Scenarios</div>
        <div class="flex flex-col gap-1">
          <Button v-for="s in SCENARIOS" :key="s.id" :data-testid="`moderator-scenario-${s.id}`" class="justify-start" @click="s.run()">{{ s.label }}</Button>
        </div>
      </section>

      <section>
        <div class="mb-1 font-strong text-fg-muted uppercase tracking-[.08em]">PCs</div>
        <div v-for="pc in pj.doc.pcs" :key="pc.id" class="flex h-7 items-center gap-1.5" :data-testid="`moderator-pc-${pc.id}`">
          <span class="min-w-0 flex-1 truncate">{{ pc.name }}</span>
          <StatusBadge v-if="rt.pcs[pc.id]" :status="rt.pcs[pc.id].status" />
          <IconButton v-if="rt.pcs[pc.id]?.status === 'offline'" title="Bring online" :size="22" bordered @click="setPC(pc.id, 'online')"><Power :size="12" /></IconButton>
          <IconButton v-else title="Take offline" :size="22" bordered @click="setPC(pc.id, 'offline', 'No heartbeat (network unreachable)')"><PowerOff :size="12" /></IconButton>
          <IconButton title="Overheat" :size="22" bordered @click="overheat(pc.id)"><Flame :size="12" /></IconButton>
        </div>
      </section>

      <section>
        <div class="mb-1 font-strong text-fg-muted uppercase tracking-[.08em]">Fail a distribution</div>
        <div class="flex items-center gap-1.5">
          <select v-model="failAsset" :class="sel" aria-label="Asset"><option v-for="a in pj.doc.assets" :key="a.id" :value="a.id">{{ a.name }}</option></select>
          <select v-model="failPc" :class="sel" aria-label="PC"><option v-for="p in pj.doc.pcs" :key="p.id" :value="p.id">{{ p.name }}</option></select>
          <IconButton title="Mark as missing" :size="22" bordered data-testid="moderator-fail" @click="failDistribution(failAsset, failPc)"><Unplug :size="12" /></IconButton>
        </div>
      </section>

      <section>
        <div class="mb-1 font-strong text-fg-muted uppercase tracking-[.08em]">Watch folder</div>
        <div class="flex gap-1.5">
          <Button :disabled="dropping || !getCommand('media.upload')" data-testid="moderator-drop" @click="drop('Scene_04_Ocean.webm', './demo/ocean.webm')"><FolderInput :size="12" />Drop new file</Button>
          <Button :disabled="dropping || !getCommand('media.upload')" @click="drop('Intro_Black_Hall_v4.webm', './demo/forest.webm')"><FolderInput :size="12" />Drop Intro v4</Button>
        </div>
      </section>

      <section>
        <div class="mb-1 font-strong text-fg-muted uppercase tracking-[.08em]">Simulator speed</div>
        <Segment :model-value="scale" stretch :options="['0.5', '1', '2', '5', '10'].map((v) => ({ value: v, label: `${v}×` }))" @update:model-value="setScale" />
        <div class="mt-1 text-fg-muted">Exposed as <code>simTimeScale</code>; simulators that don't read it ignore it.</div>
      </section>

      <Button variant="danger" data-testid="moderator-reset" @click="reset"><RotateCcw :size="12" />Reset app to seed</Button>
    </div>
  </div>
</template>
