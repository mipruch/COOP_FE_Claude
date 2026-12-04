// Dock controller: one dockview instance, layouts swapped per workspace (toJSON/fromJSON),
// so every workspace keeps the user's customisation during the session.
import { shallowRef } from 'vue'
import type { DockviewApi, SerializedDockview } from 'dockview-vue'
import type { WorkspaceId } from '@/core/model'
import { useRuntime } from '@/core/store/runtime'
import { buildDefault, panelDef, PANEL_FOR, WORKSPACES } from './panels'
import type { EntityRef } from '@/core/model'

export const dockApi = shallowRef<DockviewApi | null>(null)
const saved = new Map<WorkspaceId, SerializedDockview>()
export const customWorkspaces = shallowRef<{ id: WorkspaceId; label: string }[]>([])
/** built-in workspaces the user deleted (Alt+N or "Restore default workspaces" brings them back) */
export const hiddenWorkspaces = shallowRef<WorkspaceId[]>([])
/** user-renamed labels */
export const workspaceLabels = shallowRef<Partial<Record<WorkspaceId, string>>>({})
export const visibleWorkspaces = () => [
  ...WORKSPACES.filter((w) => !hiddenWorkspaces.value.includes(w.id)).map((w) => ({ id: w.id, label: workspaceLabels.value[w.id] ?? w.label, key: w.key })),
  ...customWorkspaces.value.map((c) => ({ id: c.id, label: workspaceLabels.value[c.id] ?? c.label, key: '' })),
]

function size() {
  const el = document.querySelector('.dockview-theme-coop') as HTMLElement | null
  return { W: el?.clientWidth ?? window.innerWidth, H: el?.clientHeight ?? window.innerHeight - 40 }
}

export function loadWorkspace(ws: WorkspaceId) {
  const api = dockApi.value
  if (!api) return
  const s = saved.get(ws)
  if (s) api.fromJSON(s)
  else { const { W, H } = size(); buildDefault(api, ws, W, H) }
}

export function switchWorkspace(ws: WorkspaceId) {
  const rt = useRuntime()
  const api = dockApi.value
  if (api && rt.workspace !== ws) saved.set(rt.workspace, api.toJSON())
  if (hiddenWorkspaces.value.includes(ws)) hiddenWorkspaces.value = hiddenWorkspaces.value.filter((x) => x !== ws)
  rt.workspace = ws
  loadWorkspace(ws)
}

export function resetWorkspace() {
  const rt = useRuntime()
  saved.delete(rt.workspace)
  loadWorkspace(rt.workspace)
}

export function saveCustomWorkspace(label: string) {
  const rt = useRuntime()
  const api = dockApi.value
  if (!api) return
  const id = `custom-${Date.now().toString(36)}` as WorkspaceId
  saved.set(id, api.toJSON())
  customWorkspaces.value = [...customWorkspaces.value, { id, label }]
  rt.workspace = id
}

/** delete a workspace (custom ones are gone; built-ins are hidden). The last one cannot be deleted. */
export function deleteWorkspace(id: WorkspaceId): boolean {
  const rt = useRuntime()
  const rest = visibleWorkspaces().filter((w) => w.id !== id)
  if (!rest.length) return false
  saved.delete(id)
  if (customWorkspaces.value.some((c) => c.id === id)) customWorkspaces.value = customWorkspaces.value.filter((c) => c.id !== id)
  else hiddenWorkspaces.value = [...hiddenWorkspaces.value, id]
  if (rt.workspace === id) { rt.workspace = rest[0].id; loadWorkspace(rest[0].id) } // no save: the deleted layout is dropped
  return true
}
export function renameWorkspace(id: WorkspaceId, label: string) { workspaceLabels.value = { ...workspaceLabels.value, [id]: label } }
export function restoreDefaultWorkspaces() { hiddenWorkspaces.value = [] }

export const hasPanel = (id: string) => !!dockApi.value?.getPanel(id)

/** show a panel: activate it if present, otherwise add it as a tab next to the active group */
export function ensurePanel(id: string, activate = true) {
  const api = dockApi.value
  if (!api) return
  const p = api.getPanel(id)
  if (p) { if (activate) p.api.setActive(); return }
  const def = panelDef(id)
  if (!def) return
  api.addPanel({ id, component: 'panel', title: def.title, params: { panel: id }, position: api.activePanel ? { referencePanel: api.activePanel.id, direction: 'within' } : undefined })
}
export function closePanel(id: string) { dockApi.value?.getPanel(id)?.api.close() }
export function togglePanel(id: string) { hasPanel(id) ? closePanel(id) : ensurePanel(id) }

/** select an object and bring a panel that shows it into view (cross-module navigation) */
export function reveal(ref: EntityRef, opts: { panel?: string; workspace?: WorkspaceId } = {}) {
  const rt = useRuntime()
  rt.select(ref)
  const target = PANEL_FOR[ref.kind]
  const panel = opts.panel ?? target?.panel
  if (panel && !hasPanel(panel)) {
    const ws = opts.workspace ?? target?.ws
    if (ws && ws !== rt.workspace && WORKSPACES.some((w) => w.id === ws)) switchWorkspace(ws)
  }
  if (panel) setTimeout(() => ensurePanel(panel), 0)
  rt.revealTick++
}
