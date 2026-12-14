<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import { useImportCountdown, type ImportBatch } from '../library/imports'

const props = defineProps<{ batch: ImportBatch }>()
const emit = defineEmits<{ switch: [batch: ImportBatch]; expire: [] }>()
const temporary = props.batch.mode === 'temporary'
const { hovering, focused } = useImportCountdown(() => emit('expire'))
const focusWithin = ref(false)
watchEffect(() => { focused.value = focusWithin.value || props.batch.saving })
</script>

<template>
  <div class="toast-message import-notice" role="status"
       @pointerenter="hovering = true" @pointerleave="hovering = false"
       @focusin="focusWithin = true" @focusout="focusWithin = false">
    <span>{{ temporary ? '临时打开' : '已加入文档库' }}<span v-if="batch.count > 1" class="import-count"> · {{ batch.count }} 份</span></span>
    <button v-if="batch.targets.size" type="button" class="toast-action" :disabled="batch.saving" @click="emit('switch', batch)">{{ temporary ? '加入文档库' : '临时打开' }}</button>
  </div>
</template>

<style>
.toast-message.import-notice:has(:disabled)::after { animation-play-state: paused; }
</style>
