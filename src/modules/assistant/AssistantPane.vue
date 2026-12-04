<script setup lang="ts">
// AI Assistant panel (Figma 91:3980). Explains state and proposes actions as chips;
// a chip only runs when the user clicks it (transparent automation, thesis 6.7.8).
import { computed, nextTick, onMounted, ref, watch, type Component } from 'vue'
import {
  ArrowRight, Check, Eraser, Eye, HardDriveUpload, Keyboard, ListPlus, Locate, MonitorPlay, Network, Radio, RotateCcw, Send, TriangleAlert, Upload,
} from 'lucide-vue-next'
import { getCommand, isEnabled, makeCtx, runCommand } from '@/core/commands'
import { findEntity } from '@/core/entities'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { customWorkspaces } from '@/shell/dock'
import { WORKSPACES } from '@/shell/panels'
import IconButton from '@/ui/IconButton.vue'
import Pill from '@/ui/Pill.vue'
import { ask, askState, chat, clearChat, type Msg } from './chat'
import { suggestPrompts, type AssistantAction } from './intents'

const pj = useProject()
const rt = useRuntime()
const draft = ref('')
const input = ref<HTMLTextAreaElement>()
const scroller = ref<HTMLElement>()

const ICON: Record<string, Component> = {
  'pc.restart': RotateCcw, 'pc.identify': Locate, 'media.redistribute': HardDriveUpload, 'assistant.applyMapping': Network,
  'assistant.createPlaylist': ListPlus, 'assistant.sendToRegion': MonitorPlay, 'live.take': Radio, 'live.discard': RotateCcw,
  'mode.toggle': Eye, 'media.upload': Upload, 'help.shortcuts': Keyboard,
}
const available = (a: AssistantAction) => { const c = getCommand(a.command); return !!c && isEnabled(c, makeCtx(a.target ?? null, a.args)) }
function run(m: Msg, i: number) {
  const a = m.actions![i]
  if (!available(a)) return
  m.ran = [...(m.ran ?? []), i]
  void runCommand(a.command, a.target ?? null, a.args)
}

const greeting = computed(() => suggestPrompts(askState()))
/** follow-ups under the latest answer, recomputed live so they never suggest what was just done */
const followUps = computed(() => suggestPrompts(askState(), chat.messages.filter((m) => m.role === 'user').map((m) => m.text)))
const context = computed(() => {
  const ws = [...WORKSPACES, ...customWorkspaces.value].find((w) => w.id === rt.workspace)?.label ?? rt.workspace
  const sel = rt.primary && findEntity(pj.doc, rt.primary)?.name
  const fallback = rt.workspace === 'timeline' ? byId(pj.doc.timelines, rt.openTimeline[rt.openTimeline.length - 1])?.name
    : rt.workspace === 'playlist' ? byId(pj.doc.playlists, rt.openPlaylist)?.name : undefined
  return [ws, sel ?? fallback].filter(Boolean).join(' · ')
})

function send(q = draft.value) {
  if (!q.trim()) return
  void ask(q)
  draft.value = ''
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send() }
}

watch(() => [chat.messages.length, chat.thinking, chat.messages[chat.messages.length - 1]?.shown], () =>
  nextTick(() => scroller.value?.scrollTo({ top: scroller.value.scrollHeight })))
onMounted(() => input.value?.focus())
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-bg text-fg" data-testid="assistant-pane">
    <div ref="scroller" class="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3" role="log" aria-live="polite">
      <!-- greeting with state-based suggestions -->
      <div v-if="!chat.messages.length" class="flex">
        <div class="flex max-w-[92%] flex-col gap-2 rounded-md border border-muted bg-surface px-2.5 py-2">
          <p class="text-md">Hi! I can help with mapping, playlists and PCs. Try one of these:</p>
          <div class="flex flex-col items-start gap-1">
            <button v-for="s in greeting" :key="s" type="button" data-testid="assistant-suggestion"
              class="flex items-center gap-1.5 rounded-sm border border-muted bg-surface px-2 py-1 text-sm hover:border-accent-border hover:bg-accent-subtle" @click="send(s)">
              <ArrowRight :size="12" class="shrink-0" />{{ s }}
            </button>
          </div>
        </div>
      </div>

      <div v-for="(m, mi) in chat.messages" :key="m.id" :class="['flex', m.role === 'user' && 'justify-end']" data-testid="assistant-message" :data-role="m.role">
        <div v-if="m.role === 'user'" class="max-w-[80%] rounded-md bg-accent-subtle px-2.5 py-2 text-md whitespace-pre-line select-text">{{ m.text }}</div>
        <div v-else class="flex max-w-[92%] min-w-0 flex-col gap-2 rounded-md border border-muted bg-surface px-2.5 py-2">
          <p class="text-md whitespace-pre-line select-text" :aria-busy="m.streaming">{{ m.streaming ? m.shown : m.text }}</p>
          <template v-if="!m.streaming">
            <div v-if="m.card || m.actions?.length" class="flex flex-col gap-2 rounded-sm border border-muted bg-bg p-2">
              <div v-if="m.card" class="flex flex-wrap items-center gap-2">
                <span class="text-sm font-strong">{{ m.card.title }}</span>
                <Pill v-if="m.card.badge" :tone="m.card.badge.tone"><TriangleAlert v-if="m.card.badge.tone === 'danger' && m.card.badge.label !== 'LIVE'" :size="10" />{{ m.card.badge.label }}</Pill>
              </div>
              <div v-if="m.actions?.length" class="flex flex-wrap gap-1.5">
                <button v-for="(a, i) in m.actions" :key="i" type="button" data-testid="assistant-action" :data-command="a.command"
                  :disabled="!available(a)" :title="!getCommand(a.command) ? 'Not available in this prototype yet' : !available(a) ? 'Not possible right now' : undefined"
                  class="flex items-center gap-1.5 rounded-sm border border-muted bg-surface px-2 py-1 text-sm hover:border-accent-border hover:bg-accent-subtle disabled:opacity-40 disabled:pointer-events-none"
                  @click="run(m, i)">
                  <Check v-if="m.ran?.includes(i)" :size="12" class="shrink-0 text-success" />
                  <component :is="ICON[a.command] ?? ArrowRight" v-else :size="12" class="shrink-0" />{{ a.label }}
                </button>
              </div>
            </div>
            <div v-if="mi === chat.messages.length - 1 && !chat.thinking && followUps.length" class="flex flex-col items-start gap-1">
              <button v-for="s in followUps" :key="s" type="button" data-testid="assistant-suggestion"
                class="flex items-center gap-1.5 rounded-sm border border-muted bg-surface px-2 py-1 text-sm text-fg-muted hover:text-fg hover:border-accent-border hover:bg-accent-subtle" @click="send(s)">
                <ArrowRight :size="12" class="shrink-0" />{{ s }}
              </button>
            </div>
          </template>
        </div>
      </div>

      <div v-if="chat.thinking" class="flex" data-testid="assistant-thinking">
        <div class="flex items-center gap-2 rounded-md border border-muted bg-surface px-2.5 py-2 text-md text-fg-muted">
          <span class="flex gap-0.5"><span v-for="i in 3" :key="i" class="dot size-1 rounded-full bg-current" :style="{ animationDelay: `${i * 0.15}s` }" /></span>
          Thinking…
        </div>
      </div>
    </div>

    <div class="flex shrink-0 flex-col gap-1.5 border-t border-muted px-3 pt-2 pb-3">
      <div class="flex items-center justify-between gap-2">
        <span class="truncate rounded-xs bg-surface px-1.5 py-0.5 text-sm text-fg-muted" data-testid="assistant-context">Context: {{ context }}</span>
        <IconButton v-if="chat.messages.length" title="Clear chat" :size="20" data-testid="assistant-clear" @click="clearChat()"><Eraser :size="12" /></IconButton>
      </div>
      <div class="flex items-end gap-2 rounded-md border border-muted bg-surface py-1 pr-1 pl-2.5 focus-within:border-accent-border">
        <textarea ref="input" v-model="draft" data-testid="assistant-input" rows="1" placeholder="Ask about your show…" aria-label="Ask the assistant"
          class="field-sizing-content max-h-28 min-h-7 flex-1 resize-none bg-transparent py-1.5 text-md text-fg outline-none placeholder:text-fg-muted" @keydown="onKey" />
        <button type="button" aria-label="Send" data-testid="assistant-send" :disabled="!draft.trim()"
          class="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-white hover:bg-accent/85 disabled:opacity-50" @click="send()">
          <Send :size="16" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dot { animation: blink 1s infinite ease-in-out; }
@keyframes blink { 0%, 80%, 100% { opacity: .25 } 40% { opacity: 1 } }
</style>
