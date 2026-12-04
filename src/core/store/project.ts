// Project document store: every edit is a named `commit` → one undo step.
// Preview/Live (UF0): `liveDoc` is what the outputs show. In Live mode each commit
// also publishes to liveDoc; in Preview mode edits stay in `doc` until Take to Live.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, toRaw, triggerRef } from 'vue'
import type { Id, ProjectDoc } from '../model'
import { seedProject } from '../seed'

// JSON, not structuredClone: reactive array methods (filter/map/slice) return proxies, and once such an
// array is assigned back into the doc (e.g. `t.clips = t.clips.filter(…)`) structuredClone throws.
// The document is plain JSON by contract, so this is lossless.
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(toRaw(x)))
const HISTORY = 100
const COLLECTIONS = ['assets', 'folders', 'timelines', 'playlists', 'pcs', 'displays', 'regions', 'groups', 'mappings'] as const

export type EditMode = 'live' | 'preview'

/** entities that differ between two docs, as "collection:id" keys (used for pending-change count) */
export function diffDocs(a: ProjectDoc, b: ProjectDoc): string[] {
  const out: string[] = []
  for (const k of COLLECTIONS) {
    const am = new Map((a[k] as { id: Id }[]).map((x) => [x.id, JSON.stringify(x)]))
    const bm = new Map((b[k] as { id: Id }[]).map((x) => [x.id, JSON.stringify(x)]))
    for (const [id, s] of am) if (bm.get(id) !== s) out.push(`${k}:${id}`)
    for (const id of bm.keys()) if (!am.has(id)) out.push(`${k}:${id}`)
  }
  if (a.name !== b.name) out.push('name')
  return out
}

export const useProject = defineStore('project', () => {
  const doc = ref<ProjectDoc>(seedProject())
  /** what is on the outputs right now. shallow: replaced wholesale, never mutated */
  const liveDoc = shallowRef<ProjectDoc>(clone(doc.value))
  const mode = ref<EditMode>('live')
  /** `live`: the live document before a hot edit (commit with `live`), so undo/redo also restore what is on air */
  type Step = { label: string; snap: ProjectDoc; live?: ProjectDoc }
  const past: Step[] = []
  const future: Step[] = []
  const historyTick = ref(0) // makes canUndo/canRedo reactive
  const saveState = ref<'saved' | 'saving'>('saved')
  const lastLabel = ref('')
  let lastCoalesce: { key: string; at: number } | null = null
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  function markSaved() {
    saveState.value = 'saving'
    clearTimeout(saveTimer)
    // ponytail: no persistence by design ("always start fresh"); this only drives the BM11 "Saved" indicator
    saveTimer = setTimeout(() => (saveState.value = 'saved'), 700)
  }

  function publishIfLive() {
    if (mode.value === 'live') liveDoc.value = clone(doc.value)
  }

  /**
   * Apply one user edit. `coalesce` merges rapid edits with the same key (slider drags,
   * typing) into a single undo step. `system` is for things that happen outside the user's
   * hands (a background transcode finishing): no undo step, and it is patched into every
   * history snapshot so undoing the user's own edits neither reverts nor loses it.
   */
  /**
   * One undoable edit. `system`: background result, no undo step. `live`: also applied to the live document right away
   * (hot edit from the Canvas "Live output" view) — other pending Preview changes stay pending.
   */
  function commit(label: string, fn: (d: ProjectDoc) => void, opts: { coalesce?: string; system?: boolean; live?: boolean } = {}) {
    if (opts.system) {
      for (const e of [...past, ...future]) { try { fn(e.snap) } catch { /* not applicable to that snapshot */ } }
      fn(doc.value) // last, so values the callback captures come from the live document
      publishIfLive()
      markSaved()
      return
    }
    const now = Date.now()
    const merge = opts.coalesce && lastCoalesce?.key === opts.coalesce && now - lastCoalesce.at < 800
    if (!merge) {
      past.push({ label, snap: clone(doc.value), live: opts.live && mode.value === 'preview' ? liveDoc.value : undefined })
      if (past.length > HISTORY) past.shift()
    }
    future.length = 0
    lastCoalesce = opts.coalesce ? { key: opts.coalesce, at: now } : null
    fn(doc.value)
    if (opts.live && mode.value === 'preview') {
      const next = clone(liveDoc.value)
      try { fn(next); liveDoc.value = next } catch { /* not applicable to what is live */ }
    }
    lastLabel.value = label
    historyTick.value++
    publishIfLive()
    markSaved()
  }

  function undo() {
    const e = past.pop()
    if (!e) return null
    future.push({ label: e.label, snap: clone(doc.value), live: e.live ? liveDoc.value : undefined })
    doc.value = e.snap
    if (e.live) liveDoc.value = e.live
    lastCoalesce = null
    historyTick.value++
    publishIfLive()
    markSaved()
    return e.label
  }
  function redo() {
    const e = future.pop()
    if (!e) return null
    past.push({ label: e.label, snap: clone(doc.value), live: e.live ? liveDoc.value : undefined })
    doc.value = e.snap
    if (e.live) liveDoc.value = e.live
    historyTick.value++
    publishIfLive()
    markSaved()
    return e.label
  }
  const canUndo = computed(() => (historyTick.value, past.length > 0))
  const canRedo = computed(() => (historyTick.value, future.length > 0))
  const undoLabel = computed(() => (historyTick.value, past[past.length - 1]?.label ?? ''))

  // ----- Preview / Live -----
  const pending = computed(() => (mode.value === 'preview' ? diffDocs(doc.value, liveDoc.value) : []))
  function setMode(m: EditMode) {
    if (m === mode.value) return
    mode.value = m
    // switching back to Live with pending edits keeps them pending until Take/Discard
  }
  function takeToLive() {
    liveDoc.value = clone(doc.value)
    triggerRef(liveDoc)
  }
  function discard() {
    commit('Discard preview changes', (d) => Object.assign(d, clone(liveDoc.value)))
  }

  function reset() {
    doc.value = seedProject()
    liveDoc.value = clone(doc.value)
    past.length = 0
    future.length = 0
    mode.value = 'live'
    historyTick.value++
  }

  return {
    doc, liveDoc, mode, saveState, lastLabel, commit, undo, redo, canUndo, canRedo, undoLabel,
    pending, setMode, takeToLive, discard, reset,
  }
})
