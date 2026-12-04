<script setup lang="ts">
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { TriangleAlert, Info } from 'lucide-vue-next'
import { computed } from 'vue'
import { activeDialog } from './dialog'
import Button from './Button.vue'
const open = computed(() => !!activeDialog.value)
function close(id: string | null) { const d = activeDialog.value; activeDialog.value = null; d?.resolve(id) }
</script>
<template>
  <DialogRoot :open="open" @update:open="(v) => !v && close(null)">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-[200] bg-black/50" />
      <DialogContent v-if="activeDialog" :data-testid="activeDialog.testid ?? 'dialog'" class="fixed left-1/2 top-[22%] z-[201] w-[460px] -translate-x-1/2 rounded-md border border-muted bg-surface p-4 shadow-2xl">
        <div class="flex gap-3">
          <TriangleAlert v-if="activeDialog.tone !== 'info'" :size="18" :class="activeDialog.tone === 'danger' ? 'text-danger' : 'text-warning'" class="shrink-0 mt-0.5" />
          <Info v-else :size="18" class="text-accent shrink-0 mt-0.5" />
          <div class="min-w-0 flex-1">
            <DialogTitle class="text-lg font-strong">{{ activeDialog.title }}</DialogTitle>
            <DialogDescription v-if="activeDialog.body" class="mt-1.5 text-md text-fg-muted leading-snug">{{ activeDialog.body }}</DialogDescription>
            <input v-if="activeDialog.input" v-model="activeDialog.input.value" data-testid="dialog-input" :placeholder="activeDialog.input.placeholder" autofocus
              class="mt-2 h-7 w-full rounded-sm border border-muted bg-bg px-2 text-md text-fg outline-none focus:border-accent" @keydown.enter="close('ok')" @focus="($event.target as HTMLInputElement).select()" />
            <ul v-if="activeDialog.list?.length" class="mt-2 max-h-40 overflow-auto rounded-sm border border-muted bg-bg p-1.5 text-md">
              <li v-for="l in activeDialog.list" :key="l" class="px-1 py-0.5 truncate">{{ l }}</li>
            </ul>
          </div>
        </div>
        <div class="mt-4 flex flex-col gap-1.5">
          <template v-for="c in activeDialog.choices" :key="c.id">
            <button v-if="c.description" type="button" :data-testid="`dialog-${c.id}`" class="rounded-sm border border-muted bg-bg px-3 py-2 text-left hover:border-accent-border hover:bg-accent-subtle" @click="close(c.id)">
              <div class="text-md font-strong">{{ c.label }}</div>
              <div class="text-sm text-fg-muted mt-0.5">{{ c.description }}</div>
            </button>
          </template>
          <div class="flex justify-end gap-2 mt-1">
            <template v-for="c in activeDialog.choices" :key="c.id">
              <Button v-if="!c.description" size="md" :data-testid="`dialog-${c.id}`" :variant="c.variant === 'primary' ? 'primary' : c.variant === 'danger' ? 'danger' : 'default'" @click="close(c.id)">{{ c.label }}</Button>
            </template>
          </div>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
