<script setup lang="ts">
import AppIcon from './AppIcon.vue'

defineProps<{ name: string; count: number; collapsed: boolean; system?: boolean; foldId: string }>()
defineEmits<{ toggle: [] }>()
</script>

<!-- 组名标签（箭头、组名、收起时的份数）是一块，后面一道线；各风格把这一块画成自己的样子（构成主义是压在墨线上的黑底标签）。 -->
<template>
  <div class="group-heading" role="heading" aria-level="2" :class="{ collapsed, system }">
    <button type="button" class="group-toggle" :data-fold-id="foldId" :aria-expanded="!collapsed"
      :aria-label="`${collapsed ? '展开' : '收起'} ${name}`" @pointerdown.stop @click="$emit('toggle')">
      <span class="group-tab">
        <AppIcon name="chevron-right" :size="14" class="group-caret" />
        <AppIcon v-if="system" name="file-temp" :size="14" class="group-mark" />
        <span class="group-name">{{ name }}</span>
        <span v-if="collapsed" class="group-count">{{ count }} 份</span>
      </span>
      <i class="group-rule" aria-hidden="true"></i>
    </button>
  </div>
</template>
