// Runtime state: not undoable, not part of Preview/Live. Device telemetry, transports,
// jobs, selection, UI routing, toasts.
import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import type {
  DistributionEntry, EntityRef, Id, PCRuntime, PlayState, TranscodeJob, WorkspaceId,
} from '../model'
import { seedDistribution, seedRuntimePCs, seedTranscodeJobs } from '../seed'
import { useProject } from './project'

export type ToastKind = 'info' | 'success' | 'warning' | 'error'
export interface Toast {
  id: number
  kind: ToastKind
  title: string
  body?: string
  action?: { label: string; run: () => void }
  timeout?: number
}

export const useRuntime = defineStore('runtime', () => {
  const pcs = reactive<Record<Id, PCRuntime>>(seedRuntimePCs())
  /** assetId → pcId → entry */
  const distribution = reactive<Record<Id, Record<Id, DistributionEntry>>>(seedDistribution())
  const transcode = ref<TranscodeJob[]>(seedTranscodeJobs())
  /** transports, keyed "timeline:id" | "playlist:id" | "region:id" | "group:id" */
  const play = reactive<Record<string, PlayState>>({
    // mid-show: Forest spans Stěna, Particles over Finale on Region 1
    'timeline:tl_main': { playing: true, time: 100, rate: 1 },
    'playlist:pl_lobby': { playing: true, time: 60, rate: 1 },
  })
  /** which timeline the toolbar's LIVE pill reports */
  const showTimelineId = ref<Id>('tl_main')

  // ----- selection -----
  const selection = ref<EntityRef[]>([])
  const primary = computed<EntityRef | null>(() => selection.value[selection.value.length - 1] ?? null)
  /** most recent selection per kind (e.g. the PC shown in the Mapping workspace's PC details) */
  const lastByKind = reactive<Partial<Record<EntityRef['kind'], EntityRef>>>({})
  function select(ref: EntityRef | null, mode: 'replace' | 'toggle' | 'add' = 'replace') {
    if (!ref) return void (selection.value = [])
    lastByKind[ref.kind] = ref
    const has = selection.value.findIndex((s) => s.kind === ref.kind && s.id === ref.id)
    if (mode === 'replace') selection.value = [ref]
    else if (mode === 'toggle') selection.value = has >= 0 ? selection.value.filter((_, i) => i !== has) : [...selection.value, ref]
    else if (has < 0) selection.value = [...selection.value, ref]
  }
  /** shift-click range: everything between the anchor (last plain / toggle click) and `ref` in `ordered` */
  let anchor: EntityRef | null = null
  function selectRange(ordered: EntityRef[], ref: EntityRef) {
    const same = (a: EntityRef, b: EntityRef) => a.kind === b.kind && a.id === b.id
    const i = anchor ? ordered.findIndex((x) => same(x, anchor!)) : -1
    const j = ordered.findIndex((x) => same(x, ref))
    if (i < 0 || j < 0) { select(ref, 'add'); anchor = ref; return }
    const [a, b] = i < j ? [i, j] : [j, i]
    selection.value = [...ordered.slice(a, b + 1).filter((x) => !same(x, ref)), ref] // clicked item = primary
    lastByKind[ref.kind] = ref
  }
  /** list click: plain = replace, ⌘/Ctrl = toggle, Shift = range over `ordered` */
  function clickSelect(ref: EntityRef, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, ordered: EntityRef[]) {
    if (e.shiftKey) return selectRange(ordered, ref)
    select(ref, e.metaKey || e.ctrlKey ? 'toggle' : 'replace')
    anchor = ref
  }
  const isSelected = (kind: EntityRef['kind'], id: Id) => selection.value.some((s) => s.kind === kind && s.id === id)
  const selectedIds = (kind: EntityRef['kind']) => selection.value.filter((s) => s.kind === kind).map((s) => s.id)

  // ----- UI routing -----
  const workspace = ref<WorkspaceId>('timeline')
  const focusedPanel = ref<string>('')
  /** timeline / playlist currently open in the editor panes (breadcrumb stack for step-into) */
  const openTimeline = ref<Id[]>(['tl_main'])
  const openPlaylist = ref<Id>('pl_lobby')
  const paletteOpen = ref(false)
  const paletteQuery = ref('')
  const moderatorOpen = ref(false)
  const shortcutsOpen = ref(false)
  /** name of a panel to flash/scroll after reveal() */
  const revealTick = ref(0)
  const renaming = ref<EntityRef | null>(null)
  /** speed factor for the simulators (distribution, transcode); set from the moderator panel */
  const timeScale = ref(1)

  // ----- toasts -----
  const toasts = ref<Toast[]>([])
  let toastId = 1
  function toast(t: Omit<Toast, 'id'>) {
    const id = toastId++
    toasts.value.push({ timeout: t.kind === 'error' ? 8000 : 4500, ...t, id })
    if (toasts.value.length > 4) toasts.value.shift()
    return id
  }
  const dismissToast = (id: number) => (toasts.value = toasts.value.filter((t) => t.id !== id))

  // ----- derived status -----
  const pcCounts = computed(() => {
    // only PCs that still exist in the project (a deleted PC keeps its runtime entry so undo brings it back as it was)
    const ids = new Set(useProject().doc.pcs.map((p) => p.id))
    const vals = Object.entries(pcs).filter(([id]) => ids.has(id)).map(([, v]) => v)
    return {
      total: vals.length,
      online: vals.filter((p) => p.status === 'online').length,
      warning: vals.filter((p) => p.status === 'warning').length,
      offline: vals.filter((p) => p.status === 'offline' || p.status === 'booting').length,
    }
  })
  const distributingCount = computed(() =>
    Object.values(distribution).filter((m) => Object.values(m).some((e) => e.state === 'distributing' || e.state === 'queued')).length,
  )
  const pcStatus = (id: Id) => pcs[id]?.status ?? 'offline'

  function playState(key: string): PlayState {
    return (play[key] ??= { playing: false, time: 0, rate: 1 })
  }

  return {
    pcs, distribution, transcode, play, showTimelineId, playState,
    selection, primary, select, selectRange, clickSelect, lastByKind, isSelected, selectedIds,
    workspace, focusedPanel, openTimeline, openPlaylist, paletteOpen, paletteQuery, moderatorOpen, shortcutsOpen, revealTick, renaming, timeScale,
    toasts, toast, dismissToast, pcCounts, distributingCount, pcStatus,
  }
})
