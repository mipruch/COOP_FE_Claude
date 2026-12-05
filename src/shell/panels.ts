// Panel registry + default workspace layouts (Figma frames 78:1372, 78:2286, 78:4183, 137:5430).
// Panels are reusable building blocks (thesis Tab. 10): same component in every workspace.
import { defineAsyncComponent, type Component } from 'vue'
import type { EntityKind, WorkspaceId } from '@/core/model'
import type { DockviewApi } from 'dockview-vue'

export interface PanelDef { id: string; title: string; component: Component }

const lazy = (f: () => Promise<{ default: Component }>) => defineAsyncComponent({ loader: f, delay: 0 })

export const PANELS: PanelDef[] = [
  { id: 'assets', title: 'Asset Browser', component: lazy(() => import('@/modules/media/AssetBrowser.vue')) },
  { id: 'timelines', title: 'Timelines', component: lazy(() => import('@/modules/timeline/TimelinesBrowser.vue')) },
  { id: 'pcs', title: 'PCs', component: lazy(() => import('@/modules/devices/PCsPane.vue')) },
  { id: 'displays', title: 'Displays', component: lazy(() => import('@/modules/devices/DisplaysPane.vue')) },
  { id: 'regions', title: 'Regions & Feeds', component: lazy(() => import('@/modules/mapping/RegionsFeeds.vue')) },
  { id: 'canvas', title: 'Canvas', component: lazy(() => import('@/modules/canvas/CanvasPane.vue')) },
  { id: 'mapping', title: 'Mapping', component: lazy(() => import('@/modules/mapping/MappingPane.vue')) },
  { id: 'regionSelection', title: 'Region Selection', component: lazy(() => import('@/modules/mapping/RegionSelection.vue')) },
  { id: 'timeline', title: 'Timeline', component: lazy(() => import('@/modules/timeline/TimelinePane.vue')) },
  { id: 'playlist', title: 'Playlist', component: lazy(() => import('@/modules/playlist/PlaylistPane.vue')) },
  { id: 'details', title: 'Details', component: lazy(() => import('./DetailsPane.vue')) },
  { id: 'pcDetails', title: 'Details', component: lazy(() => import('./PCDetailsPane.vue')) },
  { id: 'transcode', title: 'Transcode', component: lazy(() => import('@/modules/media/TranscodePane.vue')) },
  { id: 'assistant', title: 'Assistant', component: lazy(() => import('@/modules/assistant/AssistantPane.vue')) },
]
export const panelDef = (id: string) => PANELS.find((p) => p.id === id)

export const WORKSPACES: { id: WorkspaceId; label: string; key: string }[] = [
  { id: 'timeline', label: 'Timeline', key: 'alt+1' },
  { id: 'mapping', label: 'Mapping', key: 'alt+2' },
  { id: 'playlist', label: 'Playlist', key: 'alt+3' },
  { id: 'setup', label: 'Setup', key: 'alt+4' },
]

type Dir = 'left' | 'right' | 'above' | 'below' | 'within'
function add(api: DockviewApi, id: string, ref?: string, direction?: Dir, inactive = false) {
  const def = panelDef(id)!
  return api.addPanel({
    id, component: 'panel', title: def.title, params: { panel: id }, inactive,
    position: ref ? { referencePanel: ref, direction: direction ?? 'within' } : direction ? { direction: direction as 'left' } : undefined,
  })
}
const size = (api: DockviewApi, id: string, s: { width?: number; height?: number }) => api.getPanel(id)?.group.api.setSize(s)

/** Build a workspace's default layout from scratch (pixel sizes from the 1920×1080 Figma frames, scaled to window). */
export function buildDefault(api: DockviewApi, ws: WorkspaceId, W: number, H: number) {
  api.clear()
  const sx = (v: number) => Math.round((v / 1920) * W)
  const sy = (v: number) => Math.round((v / 1040) * H)
  switch (ws) {
    case 'mapping':
      add(api, 'mapping')
      add(api, 'pcs', 'mapping', 'left')
      add(api, 'assets', 'pcs', 'within', true)
      add(api, 'timelines', 'pcs', 'within', true)
      api.getPanel('pcs')?.api.setActive()
      add(api, 'pcDetails', 'mapping', 'left')
      add(api, 'details', 'mapping', 'right')
      add(api, 'regionSelection', 'mapping', 'below')
      size(api, 'pcs', { width: sx(312) }); size(api, 'pcDetails', { width: sx(338) }); size(api, 'details', { width: sx(334) }); size(api, 'mapping', { height: sy(561) })
      break
    case 'playlist':
      add(api, 'mapping')
      add(api, 'assets', 'mapping', 'left')
      add(api, 'pcs', 'assets', 'below')
      add(api, 'canvas', 'mapping', 'right')
      add(api, 'timelines', 'canvas', 'right')
      add(api, 'playlist', 'timelines', 'below')
      size(api, 'assets', { width: sx(410), height: sy(593) }); size(api, 'mapping', { width: sx(558) }); size(api, 'timelines', { width: sx(340), height: sy(269) })
      break
    case 'setup':
      add(api, 'mapping')
      add(api, 'displays', 'mapping', 'left')
      add(api, 'pcs', 'displays', 'within', true)
      api.getPanel('displays')?.api.setActive()
      add(api, 'regions', 'mapping', 'left')
      add(api, 'details', 'mapping', 'right')
      add(api, 'regionSelection', 'mapping', 'below')
      add(api, 'canvas', 'regionSelection', 'within', true)
      size(api, 'displays', { width: sx(313) }); size(api, 'regions', { width: sx(313) }); size(api, 'details', { width: sx(334) }); size(api, 'mapping', { height: sy(560) })
      break
    default: // timeline
      add(api, 'canvas')
      add(api, 'assets', 'canvas', 'left')
      add(api, 'timelines', 'assets', 'within', true)
      add(api, 'pcs', 'assets', 'within', true)
      add(api, 'regions', 'assets', 'within', true) // drag a region onto a layer: its output becomes a clip
      api.getPanel('assets')?.api.setActive()
      add(api, 'details', 'canvas', 'right')
      add(api, 'timeline', undefined, 'below')
      add(api, 'transcode', 'timeline', 'right')
      size(api, 'assets', { width: sx(313) }); size(api, 'details', { width: sx(345) }); size(api, 'timeline', { height: sy(379) }); size(api, 'transcode', { width: sx(296) })
  }
}

/** default workspace to jump to when revealing an object of a kind not visible in the current one */
export const PANEL_FOR: Partial<Record<EntityKind, { panel: string; ws: WorkspaceId }>> = {
  asset: { panel: 'assets', ws: 'timeline' }, folder: { panel: 'assets', ws: 'timeline' },
  clip: { panel: 'timeline', ws: 'timeline' }, layer: { panel: 'timeline', ws: 'timeline' }, cue: { panel: 'timeline', ws: 'timeline' },
  timeline: { panel: 'timeline', ws: 'timeline' }, playlist: { panel: 'playlist', ws: 'playlist' }, playlistItem: { panel: 'playlist', ws: 'playlist' },
  pc: { panel: 'pcs', ws: 'mapping' }, output: { panel: 'mapping', ws: 'mapping' }, mapping: { panel: 'mapping', ws: 'mapping' },
  display: { panel: 'displays', ws: 'setup' }, region: { panel: 'regions', ws: 'setup' }, group: { panel: 'regions', ws: 'setup' },
}
