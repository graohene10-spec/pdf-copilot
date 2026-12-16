<script setup lang="ts">
import { inject, nextTick, ref, watch } from 'vue'
import { ASSISTANT_MODES, ASSISTANT_NAMES, assistantName, type Mode } from '../ai/web-assistant'
import AppIcon from './AppIcon.vue'
import SiteMark from './SiteMark.vue'

const props = defineProps<{ mode: Mode; inline?: boolean; customHost?: string }>()
const emit = defineEmits<{ select: [mode: Mode] }>()
const root = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const open = ref(false)
const warm = inject<() => void>('warmWebAssistant')!

const tip = (item: Mode) => item === 'builtin' ? '返回内置助手' : assistantName(item, props.customHost)

function outside(event: Event) {
  if (!root.value?.contains(event.target as Node)) open.value = false
}
watch(open, (value, _, cleanup) => {
  if (!value) return
  warm()
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside, true)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('focusin', outside, true)
  })
  void nextTick(() => root.value?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus())
})
function close() {
  open.value = false
  button.value?.focus()
}
function rove(event: KeyboardEvent) {
  const items = [...(event.currentTarget as HTMLElement).querySelectorAll('button')]
  const at = items.indexOf(event.target as HTMLButtonElement)
  const previous = props.inline ? 'ArrowLeft' : 'ArrowUp'
  const next = props.inline ? 'ArrowRight' : 'ArrowDown'
  const keys: Record<string, number> = { [previous]: at - 1, [next]: at + 1, Home: 0, End: items.length - 1 }
  if (!(event.key in keys)) return
  event.preventDefault()
  event.stopPropagation()
  items[(keys[event.key] + items.length) % items.length].focus()
}
</script>

<template>
  <div v-if="inline" class="assistant-switch strip" role="toolbar" aria-label="切换阅读助手" @pointerdown.stop @keydown="rove">
    <button v-for="item in ASSISTANT_MODES" :key="item" type="button" class="segment" :class="{ 'return-builtin': item === 'builtin' }"
      :aria-label="item === 'builtin' ? tip(item) : ASSISTANT_NAMES[item]" :aria-pressed="item === 'builtin' ? undefined : item === mode"
      :data-tip="tip(item)" data-tip-above :tabindex="item === mode ? 0 : -1"
      @pointerenter="warm" @focus="warm" @click="emit('select', item)">
      <SiteMark :mode="item" :size="18" />
    </button>
  </div>
  <div v-else ref="root" class="assistant-switch" @pointerdown.stop>
    <button ref="button" type="button" class="switch-button" aria-label="切换阅读助手" data-tip="切换阅读助手"
      aria-haspopup="menu" :aria-expanded="open" @pointerenter="warm" @click="open = !open">
      <SiteMark mode="builtin" :size="17" />
      <i class="caret" aria-hidden="true" />
    </button>
    <Transition name="history-pop">
      <div v-if="open" class="assistant-menu" role="menu" aria-label="切换阅读助手" @keydown.stop="rove" @keydown.esc.prevent="close">
        <template v-for="item in ASSISTANT_MODES" :key="item">
          <hr v-if="item === 'claude'" />
          <button type="button" role="menuitemradio" :aria-checked="item === mode" tabindex="-1" @click="close(); emit('select', item)">
            <span class="menu-mark" aria-hidden="true"><SiteMark :mode="item" :size="17" /></span>
            {{ ASSISTANT_NAMES[item] }}
            <AppIcon v-if="item === mode" class="checked" name="check" :size="14" />
          </button>
        </template>
      </div>
    </Transition>
  </div>
</template>

<style scoped src="./assistant-shell.css"></style>
<style scoped src="./assistant-switch.css"></style>
