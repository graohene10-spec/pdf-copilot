<script setup lang="ts">
import AppIcon from './AppIcon.vue'

defineProps<{ name: string; count: number; expanded: boolean }>()
</script>

<template>
  <button type="button" class="group-heading" :aria-expanded="expanded" :aria-label="`${expanded ? '收起' : '展开'} ${name}`">
    <AppIcon :name="expanded ? 'down' : 'chevron-right'" :size="15" />
    <span class="group-chip">{{ name }}</span>
    <span v-if="!expanded" class="group-count">{{ count }} 份</span>
  </button>
</template>
