<script setup lang="ts">
import { inject, nextTick, ref, watch } from 'vue'
import { ASSISTANT_MODES, ASSISTANT_NAMES, type Mode } from '../ai/web-assistant'
import AppIcon from './AppIcon.vue'

defineProps<{ mode: Mode }>()
const emit = defineEmits<{ select: [mode: Mode] }>()
const root = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const open = ref(false)
const warm = inject<() => void>('warmWebAssistant')!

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
function navigate(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') { event.preventDefault(); close(); return }
  const items = [...root.value!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
  const at = items.indexOf(event.target as HTMLButtonElement)
  const keys: Record<string, number> = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: items.length - 1 }
  if (!(event.key in keys)) return
  event.preventDefault()
  items[(keys[event.key] + items.length) % items.length].focus()
}
</script>

<template>
  <div ref="root" class="assistant-switch" @pointerdown.stop>
    <button ref="button" type="button" class="header-button" aria-label="切换阅读助手" data-tip="切换阅读助手"
      aria-haspopup="menu" :aria-expanded="open" @click="open = !open">
      <AppIcon v-if="mode === 'builtin'" name="sparkle" :size="16" />
      <span v-else class="site-tile" aria-hidden="true"><AppIcon v-if="mode === 'custom'" name="web" :size="12" /><template v-else>{{ ASSISTANT_NAMES[mode].slice(0, 2) }}</template></span>
    </button>
    <Transition name="history-pop">
      <div v-if="open" class="assistant-menu" role="menu" aria-label="切换阅读助手" @keydown="navigate">
        <template v-for="item in ASSISTANT_MODES" :key="item">
          <hr v-if="item === 'claude'" />
          <button type="button" role="menuitemradio" :aria-checked="item === mode" tabindex="-1" @click="close(); emit('select', item)">
            <AppIcon v-if="item === 'builtin'" name="sparkle" :size="16" />
            <span v-else class="site-tile" aria-hidden="true"><AppIcon v-if="item === 'custom'" name="web" :size="12" /><template v-else>{{ ASSISTANT_NAMES[item].slice(0, 2) }}</template></span>
            {{ ASSISTANT_NAMES[item] }}
            <AppIcon v-if="item === mode" class="checked" name="check" :size="14" />
          </button>
        </template>
      </div>
    </Transition>
  </div>
</template>

<style scoped src="./assistant-shell.css"></style>
<style scoped>
.assistant-switch{position:relative;flex:none}
.assistant-switch:has(.assistant-menu){z-index:var(--z-popover)}
.header-button[aria-expanded=true]{background:var(--frost);border-color:var(--hairline);color:var(--ink)}
.site-tile{display:inline-grid;place-items:center;flex:none;width:18px;height:18px;border-radius:5px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:color-mix(in srgb,currentColor 7%,transparent);font:700 9.5px/1 var(--font-ui);letter-spacing:-.02em;color:inherit}
.assistant-menu{position:absolute;left:0;top:calc(100% + 6px);width:176px;padding:5px;z-index:var(--z-popover);border-radius:var(--r-lg);background:var(--surface);border:1px solid var(--line-soft);box-shadow:0 18px 44px -18px rgb(0 0 0 / .36),0 2px 6px rgb(0 0 0 / .08);transform-origin:16px 0;cursor:default}
.assistant-menu button{display:grid;grid-template-columns:18px 1fr auto;justify-items:start;align-items:center;text-align:left;width:100%;height:32px;gap:10px;padding:0 10px;border:0;border-radius:var(--r-sm);font-size:12.5px;color:var(--surface-ink);background:none;box-shadow:none}
.assistant-menu button[aria-checked=true]{font-weight:600}
.assistant-menu .checked{margin-left:auto;color:var(--accent)}
.assistant-menu hr{height:1px;margin:5px 8px;border:0;background:linear-gradient(90deg,transparent,var(--line-soft) 18%,var(--line-soft) 82%,transparent)}
.assistant-menu button:is(:hover,:focus-visible){background:color-mix(in srgb,var(--surface-ink) 8%,transparent);outline-offset:-2px}
.assistant-menu button:active{background:color-mix(in srgb,var(--surface-ink) 12%,transparent)}
.assistant-menu button:disabled{opacity:.45;cursor:default}
:root[data-style=sketch] .site-tile{border:1.4px solid var(--pencil);border-radius:3px}
:root[data-cx=constructivist] :is(.site-tile,.assistant-menu){border-radius:0;border:1.5px solid var(--cx-rule)}
:root[data-cx=constructivist] .site-tile{font-family:var(--cx-display)}
:root[data-cx=constructivist] [aria-checked=true]{box-shadow:inset 4px 0 0 var(--cx-red)}
</style>
