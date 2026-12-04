<script setup lang="ts">
// "?" cheat sheet, generated from the command registry (always in sync with real bindings)
import { computed } from 'vue'
import { DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { allCommands, titleOf, makeCtx } from '@/core/commands'
import { useRuntime } from '@/core/store/runtime'
import Kbd from '@/ui/Kbd.vue'
const rt = useRuntime()
const groups = computed(() => {
  const ctx = makeCtx()
  const m = new Map<string, { title: string; keys: string[] }[]>()
  for (const c of allCommands()) {
    if (!c.shortcut) continue
    const g = c.scope ? `${c.scope[0].toUpperCase()}${c.scope.slice(1)}` : c.group
    const list = m.get(g) ?? []
    list.push({ title: titleOf(c, ctx), keys: Array.isArray(c.shortcut) ? c.shortcut : [c.shortcut] })
    m.set(g, list)
  }
  return [...m.entries()]
})
</script>
<template>
  <DialogRoot v-model:open="rt.shortcutsOpen">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-[200] bg-black/50" />
      <DialogContent data-testid="shortcuts-help" class="fixed left-1/2 top-1/2 z-[201] max-h-[80vh] w-[760px] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-md border border-muted bg-surface p-5 shadow-2xl">
        <DialogTitle class="text-lg font-strong mb-3">Keyboard shortcuts</DialogTitle>
        <div class="columns-2 gap-6">
          <section v-for="[g, list] in groups" :key="g" class="mb-4 break-inside-avoid">
            <h3 class="text-sm font-strong uppercase tracking-[.08em] text-fg-muted mb-1.5">{{ g }}</h3>
            <div v-for="i in list" :key="i.title" class="flex items-center justify-between gap-3 py-0.5 text-md">
              <span class="truncate">{{ i.title }}</span>
              <span class="flex gap-1"><Kbd v-for="k in i.keys" :key="k" :keys="k" /></span>
            </div>
          </section>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
