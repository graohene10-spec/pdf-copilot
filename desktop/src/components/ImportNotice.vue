<script setup lang="ts">
import { useImportCountdown, type ImportBatch } from '../library/imports'

const props = defineProps<{ batch: ImportBatch }>()
const emit = defineEmits<{ switch: [batch: ImportBatch]; expire: [] }>()
const temporary = props.batch.mode === 'temporary'
const { hovering, focused } = useImportCountdown(() => emit('expire'))
</script>

<template>
  <div class="toast-message import-notice" role="status"
       @pointerenter="hovering = true" @pointerleave="hovering = false"
       @focusin="focused = true" @focusout="focused = false">
    <span>{{ temporary ? '临时打开' : '已加入文档库' }}<span v-if="batch.count > 1" class="import-count"> · {{ batch.count }} 份</span></span>
    <button v-if="batch.targets.size" type="button" class="toast-action" :disabled="batch.saving" @click="emit('switch', batch)">{{ temporary ? '加入文档库' : '临时打开' }}</button>
  </div>
</template>
