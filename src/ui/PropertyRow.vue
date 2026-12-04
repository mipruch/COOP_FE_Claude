<script setup lang="ts">defineProps<{ label: string; value?: string | number }>()</script>
<template>
  <div class="flex items-center gap-2 min-h-6 text-md">
    <span class="w-24 shrink-0 text-fg-muted text-sm">{{ label }}</span>
    <div class="flex-1 min-w-0 truncate text-fg"><slot>{{ value }}</slot></div>
  </div>
</template>
