<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui'
const model = defineModel<boolean>({ default: false })
defineProps<{ label?: string }>()
</script>
<template>
  <SwitchRoot v-model="model" :aria-label="label" class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full bg-muted data-[state=checked]:bg-accent transition-colors">
    <SwitchThumb class="block size-3 translate-x-0.5 rounded-full bg-white transition-transform data-[state=checked]:translate-x-3.5" />
  </SwitchRoot>
</template>
