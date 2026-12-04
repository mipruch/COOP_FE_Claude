<script lang="ts">
// One editor per rename: the same object is often named in several places at once (row + Details,
// row + graph node). Every instance showing it registers as a candidate; after a tick exactly one
// becomes the editor — the one inside the focused panel, else the first visible one.
const candidates = new Set<{ el: () => HTMLElement | undefined; claim: () => void }>()
let pending = false
function elect(focusedPanel: string) {
  if (pending) return
  pending = true
  queueMicrotask(() => setTimeout(() => {
    pending = false
    const list = [...candidates].filter((c) => c.el()?.isConnected && c.el()!.offsetParent !== null)
    const inFocus = list.find((c) => c.el()!.closest(`[data-panel="${focusedPanel}"]`))
    ;(inFocus ?? list[0])?.claim()
    candidates.clear()
  }))
}
</script>
<script setup lang="ts">
// Name that turns into an input when this entity is being renamed (F2 / context menu "Rename" / double-click).
import { nextTick, ref, watch, computed } from 'vue'
import type { EntityRef } from '@/core/model'
import { useRuntime } from '@/core/store/runtime'
import { useProject } from '@/core/store/project'
import { renameEntity } from '@/core/entities'
const p = defineProps<{ entity: EntityRef; name: string }>()
const rt = useRuntime()
const pj = useProject()
const span = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const draft = ref(p.name)
const mine = ref(false)
const wanted = computed(() => rt.renaming?.kind === p.entity.kind && rt.renaming.id === p.entity.id)
const editing = computed(() => wanted.value && mine.value)

watch(wanted, (v) => {
  if (!v) return void (mine.value = false)
  candidates.add({ el: () => span.value, claim: async () => {
    if (!wanted.value) return
    mine.value = true
    draft.value = p.name
    await nextTick()
    input.value?.focus()
    input.value?.select()
  } })
  elect(rt.focusedPanel)
}, { immediate: true })

function done(save: boolean) {
  if (!editing.value) return
  if (save && draft.value.trim() && draft.value !== p.name) pj.commit(`Rename ${p.name}`, (d) => renameEntity(d, p.entity, draft.value.trim()))
  mine.value = false
  rt.renaming = null
}
</script>
<template>
  <input v-if="editing" ref="input" v-model="draft" data-testid="rename-input" class="min-w-0 flex-1 rounded-xs border border-accent bg-bg px-1 text-md text-fg outline-none"
    @keydown.enter.stop="done(true)" @keydown.escape.stop="done(false)" @blur="done(true)" @click.stop @pointerdown.stop />
  <span v-else ref="span" class="min-w-0 truncate" @dblclick.stop="rt.renaming = entity"><slot>{{ name }}</slot></span>
</template>
