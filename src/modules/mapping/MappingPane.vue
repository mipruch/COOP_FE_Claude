<script setup lang="ts">
// Mapping (Figma 78:1365): node graph PC outputs → regions / groups. The store is authoritative;
// Vue Flow nodes/edges are recomputed from pj.doc (graph.ts) and every edit goes through pj.commit.
import { computed, markRaw, ref, watch } from 'vue'
import { useMagicKeys } from '@vueuse/core'
import { VueFlow, ConnectionMode, type Connection, type EdgeMouseEvent, type EdgeUpdateEvent, type NodeDragEvent, type NodeMouseEvent, type VueFlowStore } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Group, LayoutGrid, Maximize, SquarePlus, ZoomIn, ZoomOut } from 'lucide-vue-next'
import type { EntityRef } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { dragging, readDrop } from '@/core/dnd'
import { registerSelectAll, runCommand } from '@/core/commands'
import IconButton from '@/ui/IconButton.vue'
import Button from '@/ui/Button.vue'
import GraphNode from './GraphNode.vue'
import MappingEdge from './MappingEdge.vue'
import { buildEdges, buildNodes, canConnect, refOfNode, signalPath, targetNode, autoLayout } from './graph'
import { addToGroup, assignLayer, connect, disconnect, feed, flow, groupRegions, newRegion } from './index'

const pj = useProject()
const rt = useRuntime()
const edgeTypes = { mapping: markRaw(MappingEdge) }

// Vue Flow's own selection mirrors rt.selection, so a drag moves every selected node together
const nodes = computed(() => buildNodes(pj.doc).map((n) => { const r = refOfNode(n.id); return { ...n, selected: rt.isSelected(r.kind, r.id) } }))
registerSelectAll('mapping', () => nodes.value.map((n) => refOfNode(n.id)))
const path = computed(() => signalPath(pj.doc, rt.primary))
const edges = computed(() => buildEdges(pj.doc, rt.pcStatus).map((e) => ({
  ...e, data: { ...e.data!, hl: !!path.value?.edges.has(e.id), dim: !!path.value && !path.value.edges.has(e.id), selected: rt.isSelected('mapping', e.id) },
})))
const dim = (nodeId: string) => !!path.value && !path.value.nodes.has(nodeId)
const regionCount = computed(() => rt.selection.filter((s) => s.kind === 'region').length)

function onReady(store: VueFlowStore) {
  flow.value = store
  // open on the connected part of the graph (like Figma), not on every parked PC
  const mapped = new Set(pj.doc.mappings.flatMap((m) => [`pc:${m.pcId}`, targetNode(pj.doc, m.regionId)]))
  setTimeout(() => store.fitView({ nodes: nodes.value.filter((n) => mapped.has(n.id)).map((n) => n.id), padding: 0.1, maxZoom: 1 }), 50)
}
const mode = (e: MouseEvent) => (e.shiftKey ? 'add' : e.metaKey || e.ctrlKey ? 'toggle' : 'replace') as 'add' | 'toggle' | 'replace'
function onNodeClick({ node, event }: NodeMouseEvent) { rt.select(refOfNode(node.id), mode(event as MouseEvent)) }
function onEdgeClick({ edge, event }: EdgeMouseEvent) { rt.select({ kind: 'mapping', id: edge.id }, mode(event as MouseEvent)) }

// left-drag on empty space draws a selection box (Shift adds to the selection); middle / right drag or Space + drag pans
const { space, shift } = useMagicKeys()
let base: EntityRef[] = []
function onSelectionStart() { base = shift.value ? [...rt.selection] : [] }
function onSelectionEnd() {
  const boxed = (flow.value?.getSelectedNodes.value ?? []).map((n) => refOfNode(n.id))
  const all = [...base.filter((b) => !boxed.some((x) => x.kind === b.kind && x.id === b.id)), ...boxed]
  if (!all.length) return
  rt.selection = all
  for (const r of all) rt.lastByKind[r.kind] = r
}

function onDragStop({ nodes: moved }: NodeDragEvent) {
  pj.commit(moved.length > 1 ? `Move ${moved.length} nodes` : 'Move node', (d) => {
    for (const n of moved) d.graph.positions[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
  }, { coalesce: 'graph-move' })
}
// existing edges are validated too (they carry their id) – a mapping must not count as its own duplicate
const valid = (c: Connection & { id?: string }) => canConnect(pj.doc, c, c.id)
function onConnect(c: Connection) {
  if (!canConnect(pj.doc, c)) return
  const id = connect(c.source.slice(3), c.sourceHandle!, c.targetHandle!)
  rt.select({ kind: 'mapping', id })
}
// drag an edge end onto another handle = re-wire; drop it on empty space = disconnect
let rewired = false
function onUpdateStart() { rewired = false }
function onUpdate({ edge, connection }: EdgeUpdateEvent) {
  if (!canConnect(pj.doc, connection, edge.id)) return
  rewired = true
  pj.commit('Re-wire mapping', (d) => { const m = byId(d.mappings, edge.id); if (m) { m.pcId = connection.source.slice(3); m.outputId = connection.sourceHandle!; m.regionId = connection.targetHandle! } })
}
function onUpdateEnd({ edge }: EdgeMouseEvent) {
  if (rewired) return
  disconnect([edge.id])
  rt.toast({ kind: 'info', title: 'Disconnected', action: { label: 'Undo', run: () => pj.undo() }, timeout: 2500 })
}

// ---- drops: sources onto regions/groups (feed), PCs from the PCs pane (add to graph), regions onto groups ----
const dropKey = ref<string | null>(null)
const keyAt = (e: DragEvent) => ((e.target as HTMLElement).closest('[data-ref]') as HTMLElement | null)?.dataset.ref ?? null
const isTarget = (key: string | null) => !!key && (key.startsWith('region:') || key.startsWith('group:'))
const isLayer = (d: typeof dragging.value) => d?.type === 'entities' && d.refs.length === 1 && d.refs[0].kind === 'layer'
function accepts(key: string | null) {
  const d = dragging.value
  if (!d) return false
  if (d.type === 'source' || isLayer(d)) return isTarget(key)
  return d.refs.some((r) => r.kind === 'pc') || (d.refs.every((r) => r.kind === 'region') && !!key?.startsWith('group:'))
}
function onOver(e: DragEvent) {
  const key = keyAt(e)
  if (!accepts(key)) { dropKey.value = null; return }
  e.preventDefault()
  dropKey.value = dragging.value?.type === 'source' || isLayer(dragging.value) || key?.startsWith('group:') ? key : null
}
function onDrop(e: DragEvent) {
  const key = keyAt(e)
  dropKey.value = null
  const d = readDrop(e)
  if (!d) return
  e.preventDefault()
  if (d.type === 'source' && key) {
    const r = refOfNode(key) as { kind: 'region' | 'group'; id: string }
    if (r.kind === 'region' || r.kind === 'group') feed(r, d.source)
    return
  }
  if (d.type !== 'entities') return
  if (isTarget(key) && assignLayer(d.refs, refOfNode(key!) as { kind: 'region' | 'group'; id: string })) return
  if (key?.startsWith('group:') && d.refs.every((r) => r.kind === 'region')) return addToGroup(d.refs.map((r) => r.id), key.slice(6))
  const pcs = d.refs.filter((r) => r.kind === 'pc' && !pj.doc.graph.positions[`pc:${r.id}`])
  if (!pcs.length || !flow.value) return
  const at = flow.value.screenToFlowCoordinate({ x: e.clientX, y: e.clientY })
  pj.commit(pcs.length > 1 ? `Add ${pcs.length} PCs to mapping` : 'Add PC to mapping', (doc) => pcs.forEach((r, i) => (doc.graph.positions[`pc:${r.id}`] = { x: Math.round(at.x), y: Math.round(at.y + i * 240) })))
}

// ---- reveal: centre the node of the revealed object (adds a PC that is not in the graph yet) ----
function nodeFor(r: EntityRef | null): string | null {
  if (!r) return null
  if (r.kind === 'pc') return `pc:${r.id}`
  if (r.kind === 'output') return r.parentId ? `pc:${r.parentId}` : null
  if (r.kind === 'region') return targetNode(pj.doc, r.id)
  if (r.kind === 'group') return `group:${r.id}`
  if (r.kind === 'mapping') { const m = byId(pj.doc.mappings, r.id); return m ? `pc:${m.pcId}` : null }
  if (r.kind === 'display') { const d = byId(pj.doc.displays, r.id); return d?.pcId ? `pc:${d.pcId}` : null }
  return null
}
watch(() => rt.revealTick, () => {
  const id = nodeFor(rt.primary)
  if (!id) return
  if (id.startsWith('pc:') && !nodes.value.some((n) => n.id === id)) pj.commit('Add PC to mapping', (d) => { d.graph.positions[id] = autoLayout(d)[id] ?? { x: 40, y: 0 } })
  setTimeout(() => flow.value?.fitView({ nodes: [id], padding: 0.8, maxZoom: 1.1, duration: 300 }), 80)
})
</script>

<template>
  <div class="relative h-full w-full" data-testid="mapping-pane" @dragover="onOver" @dragleave="dropKey = null" @drop="onDrop">
    <VueFlow id="mapping" :nodes="nodes" :edges="edges" :edge-types="edgeTypes" :connection-mode="ConnectionMode.Strict" :is-valid-connection="valid"
      :delete-key-code="null" :elements-selectable="true" :selection-key-code="true" :pan-on-drag="space ? true : [1, 2]" :disable-keyboard-a11y="true" :edges-updatable="true" :min-zoom="0.2" :max-zoom="2" :zoom-on-double-click="false"
      :connection-line-options="{ style: { stroke: 'var(--color-accent)', strokeWidth: 2 } }"
      @pane-ready="onReady" @node-click="onNodeClick" @edge-click="onEdgeClick" @pane-click="rt.select(null)" @node-drag-stop="onDragStop"
      @selection-start="onSelectionStart" @selection-end="onSelectionEnd"
      @connect="onConnect" @edge-update-start="onUpdateStart" @edge-update="onUpdate" @edge-update-end="onUpdateEnd">
      <Background :gap="16" :size="1" color="var(--color-muted)" />
      <template #node-pc="{ data }"><GraphNode kind="pc" :id="data.id" :dim="dim(`pc:${data.id}`)" :drop-key="dropKey" /></template>
      <template #node-region="{ data }"><GraphNode kind="region" :id="data.id" :dim="dim(`region:${data.id}`)" :drop-key="dropKey" /></template>
      <template #node-group="{ data }"><GraphNode kind="group" :id="data.id" :dim="dim(`group:${data.id}`)" :drop-key="dropKey" /></template>
    </VueFlow>

    <div class="absolute left-3 top-3 flex flex-col gap-0.5 rounded-sm border border-muted bg-surface p-0.5">
      <IconButton title="Zoom in (+)" data-testid="mapping-zoom-in" @click="runCommand('mapping.zoomIn')"><ZoomIn :size="13" /></IconButton>
      <IconButton title="Zoom out (−)" data-testid="mapping-zoom-out" @click="runCommand('mapping.zoomOut')"><ZoomOut :size="13" /></IconButton>
      <IconButton title="Fit to view (F)" data-testid="mapping-fit" @click="runCommand('mapping.fit')"><Maximize :size="13" /></IconButton>
    </div>
    <div class="absolute right-3 top-3 flex items-center gap-1">
      <Button data-testid="mapping-new-region" title="Add a region (a named display surface)" @click="newRegion()"><SquarePlus :size="12" />Region</Button>
      <Button data-testid="mapping-new-group" :title="regionCount ? 'Group the selected regions into one spanning surface' : 'Add an empty region group'" @click="groupRegions(rt.selection.filter((s) => s.kind === 'region').map((s) => s.id))">
        <Group :size="12" />{{ regionCount > 1 ? `Group ${regionCount} regions` : 'Group' }}
      </Button>
      <Button data-testid="mapping-auto-layout" title="Arrange nodes automatically" @click="runCommand('mapping.autoLayout')"><LayoutGrid :size="12" />Auto-layout</Button>
    </div>
    <div v-if="!pj.doc.mappings.length" class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-sm bg-surface px-3 py-1.5 text-sm text-fg-muted">
      Drag from an output dot (right side of a PC) to a region to connect them.
    </div>
  </div>
</template>

<style>
.vue-flow__node { cursor: default; }
/* the selection is shown on the nodes themselves; Vue Flow's box around them would swallow clicks on handles */
.vue-flow__nodesselection-rect { display: none; }
.vue-flow__edge-updater { cursor: grab; }
.vue-flow__handle.connectingto, .vue-flow__handle.valid { box-shadow: 0 0 0 3px var(--color-accent-subtle); }
</style>
