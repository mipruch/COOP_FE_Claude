// Canvas UI state shared by the pane and its commands. Not undoable, not part of the document;
// survives the pane unmounting (workspace switches).
import { reactive } from 'vue'

export type CanvasView = '2d' | '3d'
export type CanvasMode = 'media' | 'regions'
export type GizmoTool = 'translate' | 'rotate' | 'scale'

export const ui = reactive({
  view: '2d' as CanvasView,
  /** what the gizmo edits: clip transform (Media) or region/group/display pose (Regions) */
  mode: 'media' as CanvasMode,
  tool: 'translate' as GizmoTool,
  /** show pj.liveDoc (what the outputs show) instead of the prepared doc */
  live: false,
  /** bumped by canvas.frame / frameAll; the pane frames `frameWhat` */
  frameTick: 0,
  frameWhat: 'selection' as 'selection' | 'all',
  /** rt.revealTick already handled (Show in Canvas before the pane mounted) */
  revealSeen: 0,
})

export function requestFrame(what: 'selection' | 'all') {
  ui.frameWhat = what
  ui.frameTick++
}
