<script setup lang="ts">defineProps<{ title: string }>()</script>
<template>
  <div class="flex items-center gap-2 pt-2 pb-1">
    <span class="text-sm font-strong tracking-[0.08em] uppercase text-fg-muted whitespace-nowrap">{{ title }}</span>
    <span class="h-px flex-1 bg-muted" />
    <slot />
  </div>
</template>
