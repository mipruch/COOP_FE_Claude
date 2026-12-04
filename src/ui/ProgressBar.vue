<script setup lang="ts">defineProps<{ value: number; tone?: 'accent' | 'success' | 'warning' | 'danger' }>()</script>
<template>
  <div class="h-1 w-full rounded-full bg-muted overflow-hidden" role="progressbar" :aria-valuenow="Math.round(value * 100)">
    <div class="h-full rounded-full transition-[width] duration-300" :class="{ accent: 'bg-accent', success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' }[tone ?? 'accent']" :style="{ width: Math.min(100, Math.max(0, value * 100)) + '%' }" />
  </div>
</template>
