<script setup lang="ts">defineProps<{ title: string; hint?: string }>()</script>
<template>
  <div class="flex h-full flex-col items-center justify-center gap-1 p-6 text-center">
    <slot name="icon" />
    <div class="text-md text-fg-muted">{{ title }}</div>
    <div v-if="hint" class="text-sm text-fg-muted/70 max-w-56">{{ hint }}</div>
    <slot />
  </div>
</template>
