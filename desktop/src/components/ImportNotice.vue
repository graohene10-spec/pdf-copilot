<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { setTemporary } from '../library/temporary'

const props = defineProps<{ id: string }>()
const emit = defineEmits<{ dismiss: [id: string] }>()
const saving = ref(false)
let remaining = 8000
let started = 0
let timer: number | undefined
const hovered = ref(false)
const focused = ref(false)

function syncTimer() {
  if (hovered.value || focused.value || saving.value) {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    remaining -= performance.now() - started
  } else if (timer === undefined) {
    started = performance.now()
    timer = window.setTimeout(() => emit('dismiss', props.id), remaining)
  }
}
onMounted(syncTimer)
watch([hovered, focused, saving], syncTimer)
onBeforeUnmount(() => clearTimeout(timer))

async function promote() {
  saving.value = true
  try {
    await setTemporary([props.id], false)
    emit('dismiss', props.id)
  } catch {
    saving.value = false
  }
}
</script>

<template>
  <div class="toast-message import-notice" role="status"
       @pointerenter="hovered = true" @pointerleave="hovered = false"
       @focusin="focused = true" @focusout="focused = false">
    <span>临时打开</span>
    <button type="button" class="toast-action" :disabled="saving" @click="promote">加入文档库</button>
  </div>
</template>

<style>
.toast-message.import-notice::after { animation-duration: 8s; }
.toast-message.import-notice:is(:hover, :focus-within, :has(:disabled))::after { animation-play-state: paused; }
.import-notice .toast-action:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 24%, transparent); }
.import-notice .toast-action:active { scale: .96; }
:root:has(.import-notice) .toast-message:not(.import-notice) { bottom: 112px; }
.toast-message:not(.import-notice):not(.toast-enter-active):not(.toast-leave-active) { transition: bottom var(--dur-3) var(--ease-out); }
</style>
