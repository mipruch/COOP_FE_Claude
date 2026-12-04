<script setup lang="ts">
// Right-click menu for any object. Items come from the command registry (`contexts`), so
// menus, palette and shortcuts share one code path. Right-click also selects the object.
import { ContextMenuContent, ContextMenuItem, ContextMenuPortal, ContextMenuRoot, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from 'reka-ui'
import { Check, ChevronRight } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type { EntityRef } from '@/core/model'
import { contextCommands, runCommand, shortcutLabel, titleOf } from '@/core/commands'
import { listEntities } from '@/core/entities'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'

const p = defineProps<{ entity: EntityRef; disabled?: boolean }>()
const rt = useRuntime()
const pj = useProject()
const open = ref(false)
const items = computed(() => (open.value ? contextCommands(p.entity.kind, p.entity) : []))
function onOpen(v: boolean) {
  open.value = v
  if (v && !rt.isSelected(p.entity.kind, p.entity.id)) rt.select(p.entity)
}
const sectioned = computed(() => items.value.map((it, i) => ({ ...it, sep: i > 0 && (it.cmd.menuSection ?? 5) !== (items.value[i - 1].cmd.menuSection ?? 5) })))
</script>
<template>
  <ContextMenuRoot :modal="false" @update:open="onOpen">
    <ContextMenuTrigger as-child :disabled="disabled"><slot /></ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent data-testid="context-menu" @close-auto-focus="(e: Event) => { if (rt.renaming) e.preventDefault() }" class="z-[120] min-w-52 rounded-md border border-muted bg-surface p-1 shadow-2xl text-md">
        <template v-for="it in sectioned" :key="it.cmd.id">
          <ContextMenuSeparator v-if="it.sep" class="my-1 h-px bg-muted" />
          <ContextMenuSub v-if="it.cmd.pick || it.cmd.choices">
            <ContextMenuSubTrigger class="flex h-6 items-center gap-2 rounded-xs px-2 outline-none data-[highlighted]:bg-accent data-[state=open]:bg-hover">
              <component :is="it.cmd.icon" v-if="it.cmd.icon" :size="12" class="opacity-80" />
              <span class="flex-1">{{ titleOf(it.cmd, it.ctx) }}</span><ChevronRight :size="12" />
            </ContextMenuSubTrigger>
            <ContextMenuPortal>
              <ContextMenuSubContent class="z-[121] max-h-80 min-w-44 overflow-auto rounded-md border border-muted bg-surface p-1 shadow-2xl text-md">
                <template v-if="it.cmd.pick">
                  <ContextMenuItem v-for="e in listEntities(pj.doc, it.cmd.pick.kind).filter((x) => !it.cmd.pick!.filter || it.cmd.pick!.filter(x.ref))" :key="e.ref.kind + e.ref.id" class="flex h-6 items-center gap-2 rounded-xs px-2 outline-none data-[highlighted]:bg-accent"
                    @select="runCommand(it.cmd.id, entity, { picked: e.ref })">
                    <span class="flex-1 truncate">{{ e.name }}</span><span v-if="e.hint" class="text-sm opacity-60">{{ e.hint }}</span>
                  </ContextMenuItem>
                </template>
                <template v-else>
                  <ContextMenuItem v-for="o in it.cmd.choices?.(it.ctx) ?? []" :key="o.id" class="flex h-6 items-center gap-2 rounded-xs px-2 outline-none data-[highlighted]:bg-accent"
                    @select="runCommand(it.cmd.id, entity, { choice: o.id })">
                    <Check :size="12" :class="o.checked ? 'opacity-100' : 'opacity-0'" />
                    <span class="flex-1 truncate">{{ o.label }}</span><span v-if="o.hint" class="text-sm opacity-60">{{ o.hint }}</span>
                  </ContextMenuItem>
                </template>
              </ContextMenuSubContent>
            </ContextMenuPortal>
          </ContextMenuSub>
          <ContextMenuItem v-else :class="['flex h-6 items-center gap-2 rounded-xs px-2 outline-none data-[highlighted]:bg-accent', it.cmd.danger && 'text-danger data-[highlighted]:bg-danger data-[highlighted]:text-white']"
            @select="runCommand(it.cmd.id, entity)">
            <component :is="it.cmd.icon" v-if="it.cmd.icon" :size="12" class="opacity-80" />
            <span class="flex-1">{{ titleOf(it.cmd, it.ctx) }}</span>
            <span v-if="it.cmd.shortcut" class="text-sm opacity-60">{{ shortcutLabel(it.cmd.shortcut) }}</span>
          </ContextMenuItem>
        </template>
        <div v-if="!items.length" class="px-2 py-1 text-sm text-fg-muted">No actions</div>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
