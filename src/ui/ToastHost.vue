<script setup lang="ts">
import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-vue-next'
import { watch } from 'vue'
import { useRuntime } from '@/core/store/runtime'
const rt = useRuntime()
const timers = new Map<number, ReturnType<typeof setTimeout>>()
watch(() => rt.toasts.map((t) => t.id), () => {
  for (const t of rt.toasts) if (!timers.has(t.id) && t.timeout) timers.set(t.id, setTimeout(() => { rt.dismissToast(t.id); timers.delete(t.id) }, t.timeout))
}, { immediate: true })
const icon = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleX }
const color = { info: 'text-accent', success: 'text-success', warning: 'text-warning', error: 'text-danger' }
</script>
<template>
  <div class="pointer-events-none fixed bottom-4 left-1/2 z-[300] flex w-[420px] -translate-x-1/2 flex-col gap-2">
    <TransitionGroup name="toast">
      <div v-for="t in rt.toasts" :key="t.id" data-testid="toast" class="pointer-events-auto flex items-start gap-2.5 rounded-md border border-muted bg-surface px-3 py-2.5 shadow-2xl">
        <component :is="icon[t.kind]" :size="16" :class="color[t.kind]" class="shrink-0 mt-px" />
        <div class="min-w-0 flex-1">
          <div class="text-md font-strong">{{ t.title }}</div>
          <div v-if="t.body" class="mt-0.5 text-sm text-fg-muted leading-snug">{{ t.body }}</div>
        </div>
        <button v-if="t.action" class="shrink-0 rounded-sm px-2 py-1 text-sm font-strong text-accent hover:bg-accent-subtle" @click="t.action.run(); rt.dismissToast(t.id)">{{ t.action.label }}</button>
        <button class="shrink-0 text-fg-muted hover:text-fg" @click="rt.dismissToast(t.id)"><X :size="12" /></button>
      </div>
    </TransitionGroup>
  </div>
</template>
<style>
.toast-enter-active, .toast-leave-active { transition: all .18s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(8px); }
</style>
