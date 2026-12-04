<script setup lang="ts">
// App Toolbar (Figma 85:3602, Preview variant 185:6180). Same in every workspace.
import { computed, ref } from 'vue'
import { DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuItemIndicator, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger, DropdownMenuLabel, ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from 'reka-ui'
import { ChevronDown, Plus, SlidersHorizontal, HardDriveUpload, Search, Sparkles, RotateCcw, ArrowRight, Check, X } from 'lucide-vue-next'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { fmtTC, byId } from '@/core/resolve'
import { runCommand, shortcutLabel } from '@/core/commands'
import Kbd from '@/ui/Kbd.vue'
import { PANELS } from './panels'
import { switchWorkspace, customWorkspaces, hasPanel, togglePanel, resetWorkspace, saveCustomWorkspace, dockApi, reveal, visibleWorkspaces, deleteWorkspace, renameWorkspace, restoreDefaultWorkspaces, hiddenWorkspaces } from './dock'
import { choose, askText, confirm } from '@/ui/dialog'

const pj = useProject()
const rt = useRuntime()
const showName = computed(() => byId(pj.liveDoc.timelines, rt.showTimelineId)?.name ?? '—')
const showTime = computed(() => fmtTC(rt.play[`timeline:${rt.showTimelineId}`]?.time ?? 0, byId(pj.liveDoc.timelines, rt.showTimelineId)?.fps ?? 25))
const showPlaying = computed(() => !!rt.play[`timeline:${rt.showTimelineId}`]?.playing)
const pending = computed(() => pj.pending.length)
const pcDot = computed(() => (rt.pcCounts.offline ? 'bg-danger' : rt.pcCounts.warning ? 'bg-warning' : 'bg-success'))
const workspaces = computed(() => visibleWorkspaces())
async function removeWorkspace(w: { id: typeof rt.workspace; label: string }) {
  if (workspaces.value.length <= 1) return rt.toast({ kind: 'warning', title: 'Keep at least one workspace' })
  if (!(await confirm(`Delete the “${w.label}” workspace?`, 'Its panel layout is removed. Built-in workspaces can be restored from the Panels & layout menu.', 'Delete', true))) return
  deleteWorkspace(w.id)
  rt.toast({ kind: 'info', title: `Deleted workspace “${w.label}”` })
}
async function renameWs(w: { id: typeof rt.workspace; label: string }) {
  const t = await askText('Rename workspace', w.label)
  if (t) renameWorkspace(w.id, t)
}
const layoutTick = ref(0)
const panelVisible = (id: string) => (layoutTick.value, void dockApi.value, hasPanel(id))

async function setMode(m: 'live' | 'preview') {
  if (m === 'live' && pj.mode === 'preview' && pending.value) {
    const c = await choose({
      title: `${pending.value} pending change${pending.value > 1 ? 's' : ''} in Preview`,
      body: 'Switching edits back to Live. What should happen with the changes you prepared in Preview?',
      tone: 'warning', testid: 'dialog-leave-preview',
      choices: [
        { id: 'take', label: 'Take to Live', description: 'Publish the prepared changes to the outputs now.' },
        { id: 'discard', label: 'Discard changes', description: 'Return to what is currently on the outputs.' },
        { id: 'cancel', label: 'Stay in Preview' },
      ],
    })
    if (c === 'take') runCommand('live.take')
    else if (c === 'discard') pj.discard()
    else return
  }
  pj.setMode(m)
}
function addWorkspace() {
  const n = customWorkspaces.value.length + 1
  saveCustomWorkspace(`Custom ${n}`)
  rt.toast({ kind: 'success', title: `Saved layout as “Custom ${n}”`, body: 'Your current panel arrangement is now a workspace.' })
}
</script>

<template>
  <header class="flex h-10 shrink-0 items-center border-b border-muted bg-bg px-3" data-testid="toolbar">
    <!-- Project / live status / edit target -->
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <DropdownMenuRoot>
        <DropdownMenuTrigger class="flex items-center gap-1.5 rounded-sm px-1 py-0.5 hover:bg-hover">
          <span class="text-md font-strong">{{ pj.doc.name }}</span><ChevronDown :size="12" class="text-fg-muted" />
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent :side-offset="6" align="start" class="z-[150] min-w-56 rounded-md border border-muted bg-surface p-1 text-md shadow-2xl">
            <DropdownMenuItem class="menu-item" @select="runCommand('project.save')">Save<span class="ml-auto text-sm opacity-60">{{ shortcutLabel('mod+s') }}</span></DropdownMenuItem>
            <DropdownMenuItem class="menu-item" @select="runCommand('edit.undo')" :disabled="!pj.canUndo">Undo {{ pj.undoLabel }}<span class="ml-auto text-sm opacity-60">{{ shortcutLabel('mod+z') }}</span></DropdownMenuItem>
            <DropdownMenuItem class="menu-item" @select="runCommand('edit.redo')" :disabled="!pj.canRedo">Redo<span class="ml-auto text-sm opacity-60">{{ shortcutLabel('mod+shift+z') }}</span></DropdownMenuItem>
            <DropdownMenuSeparator class="my-1 h-px bg-muted" />
            <DropdownMenuItem class="menu-item" @select="runCommand('help.shortcuts')">Keyboard shortcuts<span class="ml-auto text-sm opacity-60">?</span></DropdownMenuItem>
            <DropdownMenuItem class="menu-item" @select="runCommand('debug.moderator')">Test moderator panel<span class="ml-auto text-sm opacity-60">{{ shortcutLabel('ctrl+shift+d') }}</span></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
      <span class="text-sm text-fg-muted w-10" data-testid="save-state">{{ pj.saveState === 'saving' ? 'Saving…' : 'Saved' }}</span>
      <span class="h-4 w-px bg-muted" />
      <button class="flex items-center gap-1.5 rounded-sm bg-danger-subtle px-2 py-1" data-testid="live-pill" title="Show running on the outputs" @click="reveal({ kind: 'timeline', id: rt.showTimelineId })">
        <span :class="['size-2 rounded-full bg-danger', showPlaying && 'animate-pulse']" />
        <span class="text-sm font-strong text-danger">LIVE</span>
        <span class="text-sm text-fg tabular">{{ showName }} · {{ showTime }}</span>
      </button>
      <div class="flex items-center gap-1.5">
        <span class="text-sm text-fg-muted whitespace-nowrap">Edits go to</span>
        <div class="flex gap-0.5 rounded-sm bg-surface p-0.5" role="radiogroup" data-testid="edit-target">
          <button v-for="m in (['preview', 'live'] as const)" :key="m" role="radio" :aria-checked="pj.mode === m" :data-testid="`mode-${m}`"
            :class="['rounded-xs px-2 py-1 text-sm', pj.mode === m ? (m === 'preview' ? 'bg-warning text-black font-strong' : 'bg-muted text-fg font-strong') : 'text-fg-muted hover:text-fg']"
            :title="`${m === 'preview' ? 'Prepare changes without touching the outputs' : 'Changes go straight to the outputs'} (${shortcutLabel('mod+shift+p')})`"
            @click="setMode(m)">{{ m === 'preview' ? 'Preview' : 'Live' }}</button>
        </div>
      </div>
      <template v-if="pj.mode === 'preview'">
        <span class="flex items-center gap-1.5 rounded-sm bg-warning-subtle px-2 py-1 whitespace-nowrap" data-testid="preview-banner">
          <span class="size-2 rounded-full bg-warning" />
          <span class="text-sm font-strong text-warning">PREVIEW ≠ LIVE</span>
          <span class="text-sm text-fg" data-testid="pending-count">{{ pending }} pending change{{ pending === 1 ? '' : 's' }}</span>
        </span>
        <button class="flex items-center gap-1 rounded-sm border border-muted bg-surface px-2 py-1 text-sm hover:bg-muted disabled:opacity-40" :disabled="!pending" data-testid="discard" @click="pj.discard()"><RotateCcw :size="12" />Discard</button>
        <button class="flex items-center gap-1 rounded-sm bg-accent px-2 py-1 text-sm font-strong text-white hover:bg-accent/85 disabled:opacity-40" :disabled="!pending" data-testid="take-live" :title="shortcutLabel('mod+shift+enter')" @click="runCommand('live.take')"><ArrowRight :size="12" />Take to Live</button>
      </template>
    </div>

    <!-- Workspaces -->
    <nav class="flex shrink-0 items-center gap-0.5" data-testid="workspaces">
      <div class="flex">
        <ContextMenuRoot v-for="w in workspaces" :key="w.id">
          <ContextMenuTrigger as-child>
            <button :data-testid="`ws-${w.id}`" :aria-current="rt.workspace === w.id"
              :class="['group/ws relative flex h-10 items-center gap-1.5 px-3 border-b-2', rt.workspace === w.id ? 'border-accent' : 'border-transparent hover:bg-hover']"
              @click="switchWorkspace(w.id)">
              <span :class="['text-md', rt.workspace === w.id ? 'font-strong text-accent' : 'text-fg-muted']">{{ w.label }}</span>
              <span v-if="w.key" class="text-sm text-fg-muted">{{ shortcutLabel(w.key) }}</span>
              <span v-if="workspaces.length > 1" role="button" :data-testid="`ws-close-${w.id}`" title="Delete workspace"
                class="absolute right-0 top-1 hidden size-4 items-center justify-center rounded-xs text-fg-muted hover:bg-hover hover:text-fg group-hover/ws:flex"
                @click.stop="removeWorkspace(w)"><X :size="10" /></span>
            </button>
          </ContextMenuTrigger>
          <ContextMenuPortal>
            <ContextMenuContent class="z-[150] min-w-44 rounded-md border border-muted bg-surface p-1 text-md shadow-2xl">
              <ContextMenuItem class="menu-item" @select="renameWs(w)">Rename…</ContextMenuItem>
              <ContextMenuItem v-if="rt.workspace === w.id" class="menu-item" @select="resetWorkspace()">Reset layout</ContextMenuItem>
              <ContextMenuSeparator class="my-1 h-px bg-muted" />
              <ContextMenuItem class="menu-item text-danger" data-testid="ws-delete" :disabled="workspaces.length <= 1" @select="removeWorkspace(w)">Delete workspace</ContextMenuItem>
            </ContextMenuContent>
          </ContextMenuPortal>
        </ContextMenuRoot>
      </div>
      <span class="h-4 w-px bg-muted" />
      <button class="flex size-6 items-center justify-center rounded-sm text-fg-muted hover:bg-hover hover:text-fg" title="Save current layout as a new workspace" data-testid="ws-add" @click="addWorkspace"><Plus :size="12" /></button>
      <DropdownMenuRoot @update:open="layoutTick++">
        <DropdownMenuTrigger class="flex size-6 items-center justify-center rounded-sm text-fg-muted hover:bg-hover hover:text-fg" title="Panels & layout" data-testid="layout-menu"><SlidersHorizontal :size="12" /></DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent :side-offset="6" class="z-[150] min-w-52 rounded-md border border-muted bg-surface p-1 text-md shadow-2xl">
            <DropdownMenuLabel class="px-2 py-1 text-sm text-fg-muted">Panels in this workspace</DropdownMenuLabel>
            <DropdownMenuCheckboxItem v-for="p in PANELS" :key="p.id" :model-value="panelVisible(p.id)" class="menu-item pl-6 relative" @select.prevent="togglePanel(p.id); layoutTick++">
              <DropdownMenuItemIndicator class="absolute left-2"><Check :size="12" /></DropdownMenuItemIndicator>{{ p.id === 'pcDetails' ? 'PC Details' : p.title }}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator class="my-1 h-px bg-muted" />
            <DropdownMenuItem class="menu-item" @select="resetWorkspace()">Reset layout</DropdownMenuItem>
            <DropdownMenuItem class="menu-item" @select="addWorkspace()">Save layout as workspace</DropdownMenuItem>
            <DropdownMenuItem v-if="hiddenWorkspaces.length" class="menu-item" @select="restoreDefaultWorkspaces()">Restore default workspaces</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </nav>

    <!-- System status / search / assistant -->
    <div class="flex min-w-0 flex-1 items-center justify-end gap-4">
      <button class="flex items-center gap-1.5 rounded-sm px-1 py-0.5 hover:bg-hover" data-testid="pc-status" title="Show PCs" @click="runCommand('nav.pcs')">
        <span :class="['size-1.5 rounded-full', pcDot]" />
        <span class="text-sm text-fg whitespace-nowrap">{{ rt.pcCounts.online }} / {{ rt.pcCounts.total }} PCs online</span>
      </button>
      <button class="flex items-center gap-1.5 rounded-sm px-1 py-0.5 hover:bg-hover" data-testid="dist-status" title="Show distribution in Asset Browser" @click="runCommand('nav.assets')">
        <HardDriveUpload :size="12" :class="rt.distributingCount ? 'text-accent' : 'text-fg-muted'" />
        <span class="text-sm text-fg-muted whitespace-nowrap">{{ rt.distributingCount }} distributing</span>
      </button>
      <span class="h-4 w-px bg-muted" />
      <button class="flex h-[26px] w-[220px] shrink items-center gap-2 rounded-sm border border-muted bg-surface pl-2 pr-1 hover:border-[#4a4a4a]" data-testid="command-trigger" @click="runCommand('palette.open')">
        <Search :size="14" class="text-fg-muted" />
        <span class="flex-1 text-left text-sm text-fg-muted">Search or run a command…</span>
        <Kbd keys="mod+k" />
      </button>
      <button :class="['flex items-center gap-1.5 rounded-sm px-2 py-1', hasPanel('assistant') && dockApi ? 'bg-accent text-white' : 'bg-accent-subtle text-accent hover:bg-accent/25']" data-testid="assistant-button" @click="runCommand('assistant.toggle')">
        <Sparkles :size="14" /><span class="text-sm font-strong">Assistant</span>
      </button>
    </div>
  </header>
</template>

<style>
.menu-item { display: flex; align-items: center; gap: 8px; height: 24px; padding: 0 8px; border-radius: 2px; outline: none; }
.menu-item[data-highlighted] { background: var(--color-accent); }
.menu-item[data-disabled] { opacity: .4; }
</style>
