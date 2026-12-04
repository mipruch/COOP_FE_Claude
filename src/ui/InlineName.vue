<script setup lang="ts">
// Name that turns into an input when this entity is being renamed (F2 / context menu "Rename").
import { nextTick, ref, watch, computed } from 'vue'
import type { EntityRef } from '@/core/model'
import { useRuntime } from '@/core/store/runtime'
import { useProject } from '@/core/store/project'
import { renameEntity } from '@/core/entities'
const p = defineProps<{ entity: EntityRef; name: string }>()
const rt = useRuntime()
const pj = useProject()
const editing = computed(() => rt.renaming?.kind === p.entity.kind && rt.renaming.id === p.entity.id)
const draft = ref(p.name)
const input = ref<HTMLInputElement>()
watch(editing, async (v) => { if (v) { draft.value = p.name; await nextTick(); input.value?.focus(); input.value?.select() } })
function done(save: boolean) {
  if (!editing.value) return
  if (save && draft.value.trim() && draft.value !== p.name) pj.commit(`Rename ${p.name}`, (d) => renameEntity(d, p.entity, draft.value))
  rt.renaming = null
}
</script>
<template>
  <input v-if="editing" ref="input" v-model="draft" data-testid="rename-input" class="min-w-0 flex-1 rounded-xs border border-accent bg-bg px-1 text-md text-fg outline-none"
    @keydown.enter.stop="done(true)" @keydown.escape.stop="done(false)" @blur="done(true)" @click.stop @pointerdown.stop />
  <span v-else class="min-w-0 truncate" @dblclick.stop="rt.renaming = entity"><slot>{{ name }}</slot></span>
</template>
