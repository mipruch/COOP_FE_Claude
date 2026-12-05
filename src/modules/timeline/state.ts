// Timeline module UI state shared by the pane and its commands (zoom, snapping, clipboard)
// plus small lookups. Not undoable, not part of the document.
import { reactive } from 'vue'
import type { Clip, Id, ProjectDoc, SourceRef, Timeline } from '@/core/model'
import { assetDuration, byId, IMAGE_HOLD, sourceDuration } from '@/core/resolve'
import { useRuntime } from '@/core/store/runtime'
import { useProject } from '@/core/store/project'

export const ROW = 64 // layer row height (Figma 78:1361)
export const HEAD = 240 // layer header column
export const PAD = 12 // tracks start 12 px after the header (00:00 tick)

export const ui = reactive({
  /** pixels per second; 0 = fit on next layout */
  pps: 0,
  snap: true,
  /** visible track width, kept by the pane for "fit" */
  viewW: 1000,
})
export const MIN_PPS = 0.5
export const MAX_PPS = 1000 // close enough to label single frames
export const setZoom = (pps: number) => (ui.pps = Math.min(MAX_PPS, Math.max(MIN_PPS, pps)))

// ponytail: one in-memory clipboard for clips; no OS clipboard integration.
export const clipboard: { clips: Clip[] } = { clips: [] }

/** the timeline open in the editor (last entry of the step-into stack) */
export function openTimeline(doc = useProject().doc): Timeline | undefined {
  const rt = useRuntime()
  return byId(doc.timelines, rt.openTimeline[rt.openTimeline.length - 1]) ?? doc.timelines[0]
}
export const playKey = (id: Id) => `timeline:${id}`
export function timelineOfClip(doc: ProjectDoc, id: Id) { return doc.timelines.find((t) => t.clips.some((c) => c.id === id)) }
export function timelineOfLayer(doc: ProjectDoc, id: Id) { return doc.timelines.find((t) => t.layers.some((l) => l.id === id)) }
export function timelineOfCue(doc: ProjectDoc, id: Id) { return doc.timelines.find((t) => t.cues.some((q) => q.id === id)) }

/** latest out-point a clip may reach: source length for once-mode media, unlimited for loops and stills */
export function maxOut(doc: ProjectDoc, c: Clip): number {
  if (c.mode !== 'once' || c.source.kind === 'region') return Infinity // a live output has no end
  if (c.source.kind === 'asset') {
    const a = byId(doc.assets, c.source.id)
    if (!a || a.kind === 'image') return Infinity
    return assetDuration(a)
  }
  return sourceDuration(doc, c.source) || Infinity
}

/** default length of a new clip for a source */
export function defaultLength(doc: ProjectDoc, s: SourceRef) { return sourceDuration(doc, s) || IMAGE_HOLD }

export const isMissing = (doc: ProjectDoc, s: SourceRef) =>
  !(s.kind === 'asset' ? byId(doc.assets, s.id) : s.kind === 'playlist' ? byId(doc.playlists, s.id) : s.kind === 'region' ? byId(doc.regions, s.id) : byId(doc.timelines, s.id))
