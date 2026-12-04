// Cross-panel drag & drop contract. Every draggable writes one payload under one MIME type,
// so any panel (timeline, playlist, canvas, regions, mapping, folders) can accept any source.
import { ref } from 'vue'
import type { EntityRef, SourceRef } from './model'

export type DragPayload =
  /** content that can be played: asset / playlist / timeline (→ clip, playlist item, region feed) */
  | { type: 'source'; source: SourceRef; refs?: EntityRef[] }
  /** objects being moved/organised (folders, PCs, displays, regions, outputs, clips…) */
  | { type: 'entities'; refs: EntityRef[] }

const MIME = 'application/x-coop'
/** the payload of the drag in progress — dragover can't read dataTransfer data, so targets read this */
export const dragging = ref<DragPayload | null>(null)

export function startDrag(e: DragEvent, payload: DragPayload, label?: string) {
  dragging.value = payload
  e.dataTransfer?.setData(MIME, JSON.stringify(payload))
  e.dataTransfer?.setData('text/plain', label ?? '')
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove'
  window.addEventListener('dragend', () => (dragging.value = null), { once: true })
}

export function readDrop(e: DragEvent): DragPayload | null {
  const raw = e.dataTransfer?.getData(MIME)
  dragging.value = null
  if (raw) { try { return JSON.parse(raw) as DragPayload } catch { /* fallthrough */ } }
  return null
}

/** true if the drag carries files from the OS (upload) */
export const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
