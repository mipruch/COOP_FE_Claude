<script setup lang="ts">
// Command palette (Figma 90:3777): Suggested (from state) · Actions (registry) · Jump to (objects).
// Second step for commands with `pick` / `choices`. Tab hands the query to the Assistant.
import { computed, nextTick, ref, watch, type Component } from 'vue'
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import {
  AudioLines, ChartGantt, ChevronRight, Crop, Film, Group, Image, ListVideo, Monitor, Projector, Radio, Replace, RefreshCw, Search, Server, Sparkles, SquareTerminal, TriangleAlert,
} from 'lucide-vue-next'
import { allCommands, getCommand, isEnabled, makeCtx, runCommand, titleOf, type Command } from '@/core/commands'
import { findEntity, KIND_LABEL, listEntities } from '@/core/entities'
import type { EntityKind, EntityRef } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { reveal } from '@/shell/dock'
import Kbd from '@/ui/Kbd.vue'
import { fuzzy, recency, touch } from './fuzzy'

type Group = 'Suggested' | 'Actions' | 'Jump to' | 'Assistant' | 'Step'
interface Item {
  key: string
  group: Group
  icon?: Component
  title: string
  /** text after the title, e.g. "→ COOP HD" (context target) */
  suffix?: string
  hint?: string
  keys?: string | string[]
  idx?: number[]
  score: number
  tone?: 'danger' | 'warning'
  run: () => void
}
interface Step { cmd: Command; target: EntityRef | null; label: string; placeholder: string }

const pj = useProject()
const rt = useRuntime()
const input = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()
const step = ref<Step | null>(null)
const active = ref(0)
let savedQuery = ''

const q = computed({ get: () => rt.paletteQuery, set: (v) => (rt.paletteQuery = v) })

function close() {
  rt.paletteOpen = false
}
watch(() => rt.paletteOpen, (open) => {
  if (open) { active.value = 0; return }
  step.value = null
  rt.paletteQuery = ''
})

/** close first, then run, so focus/toasts land in the app */
function exec(key: string, fn: () => void) {
  touch(key)
  close()
  void nextTick(fn)
}

// ---------- items ----------
const ENTITY_KINDS: EntityKind[] = ['region', 'pc', 'display', 'asset', 'timeline', 'playlist']
function entityIcon(ref: EntityRef): Component {
  switch (ref.kind) {
    case 'region': return Crop
    case 'group': return Group
    case 'pc': return Server
    case 'display': return byId(pj.doc.displays, ref.id)?.kind === 'projector' ? Projector : Monitor
    case 'asset': { const k = byId(pj.doc.assets, ref.id)?.kind; return k === 'audio' ? AudioLines : k === 'image' ? Image : Film }
    case 'timeline': return ChartGantt
    case 'playlist': return ListVideo
    default: return ChevronRight
  }
}
const STATUS = { online: 'Online', warning: 'Warning', offline: 'Offline', booting: 'Restarting' }
function entityHint(ref: EntityRef, base?: string): string {
  if (ref.kind === 'pc') return `PC · ${STATUS[rt.pcStatus(ref.id)]}${base ? ` · ${base}` : ''}` // base = IP (listEntities)
  if (ref.kind === 'asset') { const k = byId(pj.doc.assets, ref.id)?.kind; return k === 'image' ? 'Image' : `${k === 'audio' ? 'Audio' : 'Video'} asset` }
  if (ref.kind === 'region') return `Region${base ? ` · ${base}` : ''}`
  return KIND_LABEL[ref.kind]
}
function openEntity(ref: EntityRef) {
  if (ref.kind === 'timeline' && getCommand('timeline.open')) return void runCommand('timeline.open', ref)
  if (ref.kind === 'playlist' && getCommand('playlist.open')) return void runCommand('playlist.open', ref)
  reveal(ref)
}

/** fuzzy against the title, then the hint (no highlight); null = filtered out */
function match(title: string, hint?: string) {
  const m = fuzzy(q.value, title)
  if (m) return m
  const h = hint ? fuzzy(q.value, hint) : null
  return h ? { score: h.score / 4, idx: [] } : null
}

const primary = computed(() => rt.primary)
const primaryName = computed(() => (primary.value ? findEntity(pj.doc, primary.value)?.name : undefined))

function suggestions(): Item[] {
  const out: Omit<Item, 'score' | 'group'>[] = []
  for (const pc of pj.doc.pcs) {
    const s = rt.pcs[pc.id]?.status
    if (s === 'offline' || s === 'warning') {
      const ref = { kind: 'pc' as const, id: pc.id }
      out.push({ key: `pc:${pc.id}`, icon: TriangleAlert, tone: s === 'offline' ? 'danger' : 'warning', title: `Show ${pc.name} (${s === 'offline' ? 'offline' : rt.pcs[pc.id].reason ?? 'warning'})`, hint: 'PC', run: () => exec(`pc:${pc.id}`, () => reveal(ref)) })
    }
  }
  const take = getCommand('live.take')
  if (take && isEnabled(take, makeCtx())) out.push({ key: 'live.take', icon: Radio, title: titleOf(take, makeCtx()), hint: 'Preview', keys: take.shortcut, run: () => exec('live.take', () => runCommand('live.take')) })
  const p = primary.value
  if (p?.kind === 'asset' && getCommand('media.replaceVersion')) {
    out.push({ key: 'media.replaceVersion', icon: Replace, title: `Replace ${primaryName.value} with new version…`, hint: 'Media', run: () => exec('media.replaceVersion', () => runCommand('media.replaceVersion', p)) })
  }
  if (getCommand('media.redistribute')) {
    for (const [assetId, m] of Object.entries(rt.distribution)) {
      const pcId = Object.keys(m).find((k) => m[k].state === 'missing' && !m[k].pendingWhenOnline)
      const a = byId(pj.doc.assets, assetId)
      if (!pcId || !a) continue
      const ref = { kind: 'asset' as const, id: assetId }
      out.push({ key: `redistribute:${assetId}`, icon: RefreshCw, title: `Redistribute ${a.name}`, hint: `Missing on ${byId(pj.doc.pcs, pcId)?.name ?? pcId}`, run: () => exec('media.redistribute', () => runCommand('media.redistribute', ref)) })
      break
    }
  }
  const toggle = getCommand('assistant.toggle')
  if (q.value.trim()) out.push({ key: 'assistant.ask', icon: Sparkles, title: `Ask Assistant: “${q.value.trim()}”`, hint: 'Tab', run: askAssistant })
  else if (toggle) out.push({ key: 'assistant.toggle', icon: Sparkles, title: 'Ask Assistant…', hint: 'AI', keys: toggle.shortcut, run: () => exec('assistant.toggle', () => runCommand('assistant.toggle')) })
  return out.flatMap((x): Item[] => {
    // with a query, "ask" goes last so Enter runs the best match (Tab asks)
    if (x.key === 'assistant.ask') return [{ ...x, group: 'Assistant' as const, score: -1, idx: [] }]
    const m = match(x.title, x.hint)
    return m ? [{ ...x, group: 'Suggested' as const, score: m.score, idx: m.idx }] : []
  })
}

function actions(): Item[] {
  const out: Item[] = []
  const p = primary.value
  for (const c of allCommands()) {
    if (c.hidden || c.group === 'Debug') continue
    // context-aware: a command for the selected kind runs on the selection
    const onSel = !!p && !!c.contexts?.includes(p.kind)
    const pickIsTarget = !!c.pick && (!c.contexts || c.contexts.includes(c.pick.kind))
    const needsStep = (!!c.pick && !(onSel && c.pick.kind === p!.kind)) || !!c.choices
    const target = onSel ? p : null
    const ctx = makeCtx(target, onSel && c.pick?.kind === p!.kind ? { picked: p } : undefined)
    // a pick-the-target command is checked per picked entity, in the step
    if (!(c.pick && pickIsTarget && !onSel) && !isEnabled(c, ctx)) continue
    const title = titleOf(c, ctx)
    const m = match(title, c.hint ?? c.group)
    if (!m) continue
    out.push({
      key: c.id, group: 'Actions', icon: c.icon, title, suffix: onSel ? `→ ${primaryName.value}` : undefined,
      hint: c.hint ?? (c.pick && !onSel ? c.pick.placeholder : undefined), keys: c.shortcut, score: m.score, idx: m.idx,
      run: () => {
        if (needsStep) return enterStep({ cmd: c, target: pickIsTarget && !onSel ? null : target, label: title, placeholder: c.pick?.placeholder ?? 'Choose…' })
        exec(c.id, () => runCommand(c.id, target, onSel && c.pick ? { picked: p } : undefined))
      },
    })
  }
  return out
}

function jumps(): Item[] {
  const out: Item[] = []
  for (const kind of ENTITY_KINDS) for (const e of listEntities(pj.doc, kind)) {
    const hint = entityHint(e.ref, e.hint)
    const m = match(e.name, hint)
    if (!m) continue
    const key = `${e.ref.kind}:${e.ref.id}`
    out.push({ key, group: 'Jump to', icon: entityIcon(e.ref), title: e.name, hint, score: m.score, idx: m.idx, run: () => exec(key, () => openEntity(e.ref)) })
  }
  return out
}

function stepItems(s: Step): Item[] {
  const c = s.cmd
  if (c.choices) {
    const ctx = makeCtx(s.target)
    return c.choices(ctx).flatMap((ch) => {
      const m = match(ch.label, ch.hint)
      return m ? [{ key: ch.id, group: 'Step' as const, title: ch.label, hint: ch.checked ? `${ch.hint ? ch.hint + ' · ' : ''}current` : ch.hint, score: m.score, idx: m.idx, run: () => exec(c.id, () => runCommand(c.id, s.target, { choice: ch.id })) }] : []
    })
  }
  const kind = c.pick!.kind
  return listEntities(pj.doc, kind).flatMap((e) => {
    if (c.pick!.filter && !c.pick!.filter(e.ref)) return []
    const target = s.target ?? e.ref
    if (!isEnabled(c, makeCtx(target, { picked: e.ref }))) return []
    const hint = entityHint(e.ref, e.hint)
    const m = match(e.name, hint)
    const key = `${e.ref.kind}:${e.ref.id}`
    return m ? [{ key, group: 'Step' as const, icon: entityIcon(e.ref), title: e.name, hint, score: m.score, idx: m.idx, run: () => exec(c.id, () => runCommand(c.id, target, { picked: e.ref })) }] : []
  })
}

const rank = (a: Item, b: Item) => b.score - a.score || recency(a.key) - recency(b.key)
const groups = computed<{ name: Group; items: Item[] }[]>(() => {
  if (!rt.paletteOpen) return []
  if (step.value) return [{ name: 'Step', items: stepItems(step.value).sort(rank) }]
  const searching = !!q.value.trim()
  const all = suggestions()
  const ask = all.filter((i) => i.group === 'Assistant')
  const sug = all.filter((i) => i.group === 'Suggested').sort(rank).slice(0, 5)
  const seen = new Set(sug.map((i) => i.key.replace(/^redistribute:.*/, 'media.redistribute')))
  const act = actions().filter((i) => !seen.has(i.key)).sort(rank)
  const jmp = jumps().filter((i) => !seen.has(i.key)).sort(rank).slice(0, searching ? 12 : 4)
  return ([{ name: 'Suggested', items: sug }, { name: 'Actions', items: act }, { name: 'Jump to', items: jmp }, { name: 'Assistant', items: ask }] as const)
    .filter((g) => g.items.length).map((g) => ({ name: g.name, items: [...g.items] }))
})
const flat = computed(() => groups.value.flatMap((g) => g.items))
watch(() => [q.value, step.value], () => (active.value = 0))
watch(active, (i) => nextTick(() => listEl.value?.querySelector(`[data-index="${i}"]`)?.scrollIntoView({ block: 'nearest' })))

function enterStep(s: Step) {
  savedQuery = q.value
  step.value = s
  q.value = ''
  input.value?.focus()
}
function back() {
  step.value = null
  q.value = savedQuery
}
function askAssistant() {
  const text = q.value.trim()
  touch('assistant.ask')
  close()
  void nextTick(() => runCommand('assistant.ask', null, { q: text }))
}

function onKey(e: KeyboardEvent) {
  const n = flat.value.length
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    if (n) active.value = (active.value + (e.key === 'ArrowDown' ? 1 : -1) + n) % n
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault()
    flat.value[active.value]?.run()
  } else if (e.key === 'Escape') {
    // handled here (not by Reka) so it never reaches the global Esc = deselect
    e.preventDefault()
    e.stopPropagation()
    if (step.value) back()
    else close()
  } else if (e.key === 'Tab') {
    e.preventDefault()
    if (!step.value) askAssistant()
  } else if (e.key === 'Backspace' && step.value && !q.value) {
    e.preventDefault()
    back()
  }
}

/** split a title into highlighted / plain runs */
function runs(text: string, idx?: number[]) {
  if (!idx?.length) return [{ t: text, hit: false }]
  const set = new Set(idx)
  const out: { t: string; hit: boolean }[] = []
  ;[...text].forEach((ch, i) => {
    const hit = set.has(i)
    const last = out[out.length - 1]
    if (last && last.hit === hit) last.t += ch
    else out.push({ t: ch, hit })
  })
  return out
}
const indexOf = (it: Item) => flat.value.indexOf(it)
const optId = (i: number) => `palette-opt-${i}`
const testId = (it: Item) => `palette-item-${it.key}`
</script>

<template>
  <DialogRoot :open="rt.paletteOpen" @update:open="(v) => (rt.paletteOpen = v)">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-[150] bg-black/40" />
      <DialogContent data-testid="palette" class="fixed left-1/2 top-[12vh] z-[151] flex w-[560px] -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-muted bg-surface shadow-2xl outline-none"
        @keydown="onKey" @escape-key-down.prevent @open-auto-focus.prevent="input?.focus()">
        <DialogTitle class="sr-only">Command palette</DialogTitle>
        <DialogDescription class="sr-only">Search commands and objects. Arrow keys to move, Enter to run, Tab to ask the assistant.</DialogDescription>
        <div class="flex shrink-0 items-center gap-2.5 border-b border-muted px-4 py-3">
          <Search :size="16" class="shrink-0 text-fg-muted" />
          <span v-if="step" data-testid="palette-step" class="flex max-w-[45%] shrink-0 items-center gap-1 rounded-xs bg-accent-subtle px-1.5 py-0.5 text-sm font-strong text-accent">
            <span class="truncate">{{ step.label }}</span><ChevronRight :size="10" />
          </span>
          <input ref="input" v-model="q" data-testid="palette-input" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="palette-listbox"
            :aria-activedescendant="flat.length ? optId(active) : undefined" :placeholder="step ? step.placeholder : 'Type a command or search…'"
            class="min-w-0 flex-1 bg-transparent text-lg text-fg outline-none placeholder:text-fg-muted" spellcheck="false" autocomplete="off" />
          <Kbd text="esc" />
        </div>

        <div id="palette-listbox" ref="listEl" role="listbox" aria-label="Results" class="flex max-h-[418px] flex-col gap-0.5 overflow-y-auto p-1.5">
          <div v-for="g in groups" :key="g.name" role="group" :aria-labelledby="`palette-g-${g.name}`" class="flex flex-col gap-0.5">
            <div v-if="g.name !== 'Step'" :id="`palette-g-${g.name}`" class="px-2.5 pt-1.5 pb-0.5 text-sm font-strong text-fg-muted">{{ g.name }}</div>
            <div v-for="it in g.items" :id="optId(indexOf(it))" :key="it.key" role="option" :aria-selected="indexOf(it) === active" :data-index="indexOf(it)" :data-testid="testId(it)"
              :class="['flex h-9 shrink-0 items-center gap-2.5 rounded-sm px-2.5', indexOf(it) === active && 'bg-accent-subtle']"
              @mousemove="active = indexOf(it)" @mousedown.prevent @click="it.run()">
              <component :is="it.icon ?? SquareTerminal" :size="16" :class="['shrink-0', it.tone === 'danger' ? 'text-danger' : it.tone === 'warning' ? 'text-warning' : 'text-fg']" />
              <div class="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap">
                <span class="truncate text-md text-fg"><template v-for="(r, i) in runs(it.title, it.idx)" :key="i"><mark v-if="r.hit" class="bg-transparent font-strong text-accent">{{ r.t }}</mark><template v-else>{{ r.t }}</template></template></span>
                <span v-if="it.suffix" class="truncate text-md text-accent">{{ it.suffix }}</span>
                <span v-if="it.hint" class="shrink-0 text-sm text-fg-muted">{{ it.hint }}</span>
              </div>
              <Kbd v-if="it.keys" :keys="it.keys" />
            </div>
          </div>
          <div v-if="!flat.length" class="px-2.5 py-6 text-center text-md text-fg-muted">
            No matches.<template v-if="!step"> Press <Kbd text="Tab" /> to ask the Assistant.</template>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-4 border-t border-muted bg-bg px-4 py-2 text-sm text-fg-muted">
          <span class="flex items-center gap-1.5"><Kbd text="↑↓" />Navigate</span>
          <span class="flex items-center gap-1.5"><Kbd text="↵" />Run</span>
          <span class="flex items-center gap-1.5"><Kbd text="esc" />{{ step ? 'Back' : 'Close' }}</span>
          <span class="flex-1" />
          <span v-if="!step" class="flex items-center gap-1.5"><Sparkles :size="12" class="text-accent" />Tab to ask Assistant</span>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
