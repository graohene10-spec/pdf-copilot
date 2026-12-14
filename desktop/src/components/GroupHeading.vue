<script setup lang="ts">
import AppIcon from './AppIcon.vue'

defineProps<{ name: string; count: number; collapsed: boolean; system?: boolean; foldId: string }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <div class="group-heading" role="heading" aria-level="2" :class="{ collapsed, system }">
    <button type="button" class="group-toggle" :data-fold-id="foldId" :aria-expanded="!collapsed"
      :aria-label="`${collapsed ? '展开' : '收起'} ${name}`" @pointerdown.stop @click="$emit('toggle')">
      <AppIcon name="chevron-right" :size="14" class="group-caret" />
      <AppIcon v-if="system" name="file-temp" :size="14" class="group-mark" />
      <span class="group-name">{{ name }}</span>
      <span v-if="collapsed" class="group-count">{{ count }} 份</span>
      <i class="group-rule" aria-hidden="true"></i>
    </button>
  </div>
</template>
