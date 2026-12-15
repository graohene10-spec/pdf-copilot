<script setup lang="ts">
import { inject, nextTick, ref, watch } from 'vue'
import { ASSISTANT_MODES, ASSISTANT_NAMES, type Mode } from '../ai/web-assistant'
import AppIcon from './AppIcon.vue'

// 两种摆法，同一个开关：
// - 内置助手的标题栏里收成一格（当前助手 + 下拉角），点开是菜单；这时没有网页，菜单不会把网页挡掉。
// - 网页助手的标题栏里摊开成一排分段，一下就换；整排都在标题栏里，不压网页槽，网页不会闪没。
const props = defineProps<{ mode: Mode; inline?: boolean; customHost?: string }>()
const emit = defineEmits<{ select: [mode: Mode] }>()
const root = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const open = ref(false)
const warm = inject<() => void>('warmWebAssistant')!

const tip = (item: Mode) => item === 'custom' && props.customHost ? props.customHost : ASSISTANT_NAMES[item]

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
// 摊开的一排是一个工具条：Tab 进来落在当前助手上，左右键挪，Enter / 空格才换（方向键不换站，免得一路加载过去）。
function rove(event: KeyboardEvent) {
  const items = [...root.value!.querySelectorAll<HTMLButtonElement>('button')]
  const at = items.indexOf(event.target as HTMLButtonElement)
  const keys: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: items.length - 1 }
  if (at < 0 || !(event.key in keys)) return
  event.preventDefault()
  event.stopPropagation()
  items[(keys[event.key] + items.length) % items.length].focus()
}
</script>

<template>
  <div v-if="inline" ref="root" class="assistant-switch strip" role="toolbar" aria-label="切换阅读助手" @pointerdown.stop @keydown="rove">
    <template v-for="item in ASSISTANT_MODES" :key="item">
      <button v-if="item === 'builtin'" type="button" class="segment return-builtin" aria-label="返回内置助手" data-tip="返回内置助手" data-tip-above
        tabindex="-1" @click="emit('select', item)"><AppIcon name="sparkle" :size="15" /></button>
      <button v-else type="button" class="segment" :aria-label="ASSISTANT_NAMES[item]" :aria-pressed="item === mode" :data-tip="tip(item)" data-tip-above
        :tabindex="item === mode ? 0 : -1" @click="emit('select', item)"><AppIcon v-if="item === 'custom'" name="web" :size="14" /><template v-else>{{ ASSISTANT_NAMES[item].slice(0, 2) }}</template></button>
    </template>
  </div>
  <div v-else ref="root" class="assistant-switch" @pointerdown.stop>
    <button ref="button" type="button" class="switch-button" aria-label="切换阅读助手" data-tip="切换阅读助手"
      aria-haspopup="menu" :aria-expanded="open" @click="open = !open">
      <span class="site-tile" aria-hidden="true"><AppIcon v-if="mode === 'builtin'" name="sparkle" :size="14" /><AppIcon v-else-if="mode === 'custom'" name="web" :size="12" /><template v-else>{{ ASSISTANT_NAMES[mode].slice(0, 2) }}</template></span>
      <i class="caret" aria-hidden="true" />
    </button>
    <Transition name="history-pop">
      <div v-if="open" class="assistant-menu" role="menu" aria-label="切换阅读助手" @keydown="navigate">
        <template v-for="item in ASSISTANT_MODES" :key="item">
          <hr v-if="item === 'claude'" />
          <button type="button" role="menuitemradio" :aria-checked="item === mode" tabindex="-1" @click="close(); emit('select', item)">
            <span class="site-tile" aria-hidden="true"><AppIcon v-if="item === 'builtin'" name="sparkle" :size="14" /><AppIcon v-else-if="item === 'custom'" name="web" :size="12" /><template v-else>{{ ASSISTANT_NAMES[item].slice(0, 2) }}</template></span>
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

/* ---- 字母方块：站名前两个字母（自定义用地球，内置用星芒），不用任何站点的标志 ---- */
.site-tile{display:inline-grid;place-items:center;flex:none;width:20px;height:20px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:color-mix(in srgb,currentColor 7%,transparent);font:700 9.5px/1 var(--font-ui);letter-spacing:-.02em;color:inherit}

/* ---- 收起的一格：当前助手的方块 + 右下一个下拉角。和旁边的幽灵图标分开：它有框、有角 ---- */
.switch-button{position:relative;display:flex;align-items:center;gap:5px;flex:none;height:32px;padding:0 7px 0 5px;border:1px solid var(--hairline);border-radius:var(--r-control);background:var(--frost);box-shadow:none;color:var(--ink)}
.switch-button:hover:not(:disabled){background:var(--frost-hover)}
.switch-button[aria-expanded=true]{background:var(--frost-hover);border-color:color-mix(in srgb,var(--ink) 28%,transparent)}
.switch-button .site-tile{width:22px;height:22px;border:0;background:none}
.caret{width:0;height:0;border-left:3.5px solid transparent;border-right:3.5px solid transparent;border-top:4px solid currentColor;opacity:.7;transition:transform var(--dur-2) var(--ease-out)}
.switch-button[aria-expanded=true] .caret{transform:rotate(180deg)}

/* ---- 菜单 ---- */
.assistant-menu{position:absolute;left:0;top:calc(100% + 6px);width:184px;padding:5px;z-index:var(--z-popover);border-radius:var(--r-lg);background:var(--surface);border:1px solid var(--line-soft);box-shadow:0 18px 44px -18px rgb(0 0 0 / .36),0 2px 6px rgb(0 0 0 / .08);transform-origin:16px 0;cursor:default}
.assistant-menu button{display:grid;grid-template-columns:20px 1fr auto;justify-items:start;align-items:center;text-align:left;width:100%;height:34px;gap:10px;padding:0 10px 0 8px;border:0;border-radius:var(--r-sm);font-size:12.5px;color:var(--surface-ink);background:none;box-shadow:none}
.assistant-menu button[aria-checked=true]{font-weight:600}
.assistant-menu .checked{margin-left:auto;color:var(--accent)}
.assistant-menu hr{height:1px;margin:5px 8px;border:0;background:linear-gradient(90deg,transparent,var(--line-soft) 18%,var(--line-soft) 82%,transparent)}
.assistant-menu button:is(:hover,:focus-visible){background:color-mix(in srgb,var(--surface-ink) 8%,transparent);outline-offset:-2px}
.assistant-menu button:active{background:color-mix(in srgb,var(--surface-ink) 12%,transparent)}
.assistant-menu button:disabled{opacity:.45;cursor:default}

/* ---- 摊开的一排（网页助手）：分段控件，当前的那段是选中块 ---- */
.strip{display:flex;align-items:center;gap:1px;height:32px;padding:2px;border:1px solid var(--hairline);border-radius:var(--r-control);background:var(--frost)}
.segment{position:relative;display:grid;place-items:center;flex:none;width:28px;height:26px;padding:0;border:0;border-radius:calc(var(--r-control) - 3px);background:none;box-shadow:none;font:700 10.5px/1 var(--font-ui);letter-spacing:-.01em;color:var(--secondary)}
.segment:hover:not([aria-pressed=true]){background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink)}
.segment:focus-visible{outline-offset:-2px}
.segment:active:not([aria-pressed=true]){background:color-mix(in srgb,var(--ink) 13%,transparent)}
.segment[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:0 1px 3px rgb(0 0 0 / .16),0 0 0 .5px var(--hairline);cursor:default}
.return-builtin{margin-right:4px}
.return-builtin::after{content:'';position:absolute;right:-3px;top:6px;bottom:6px;width:1px;background:var(--hairline)}
@container ai-header (max-width: 300px){.segment{width:25px}.return-builtin{margin-right:3px}}

/* ---- 铅笔草稿 ---- */
:root[data-style=sketch] .site-tile{border:1.4px solid var(--pencil);border-radius:3px}
:root[data-style=sketch] .switch-button .site-tile{border:0}
/* 铅笔描的框：同工具条上的按钮，真正的边框隐去，换成一圈经过噪声扰动的笔迹。 */
:root[data-style=sketch] :is(.switch-button,.strip){border-color:transparent;border-radius:5px;background:transparent}
:root[data-style=sketch] :is(.switch-button,.strip)::before{content:'';position:absolute;inset:0;border:1.6px solid var(--pencil);border-radius:inherit;filter:url(#sk-pencil);opacity:.88;pointer-events:none}
:root[data-style=sketch] .strip{position:relative}
:root[data-style=sketch] .assistant-menu{border-width:1.5px;border-color:var(--glass-outline);background-color:var(--paper)}
:root[data-style=sketch] .segment{font-family:var(--font-hand-input);font-size:13px;font-weight:400;border-radius:40% 46% 42% 48%}
:root[data-style=sketch] .segment:hover:not([aria-pressed=true]){background:rgb(255 226 120 / .6)}
:root[data-style=sketch] .segment[aria-pressed=true]{background:rgb(255 226 120 / .75);box-shadow:none;color:var(--ink)}
:root[data-style=sketch][data-theme=dark] .segment[aria-pressed=true]{background:rgb(255 214 90 / .32)}
:root[data-style=sketch] .return-builtin::after{background:var(--pencil);opacity:.5}

/* ---- 暖色极简：细线框，选中是一块浅底 ---- */
:root[data-style=warm]:not([data-cx]) :is(.switch-button,.strip){border-color:var(--warm-rule);background:transparent}
:root[data-style=warm]:not([data-cx]) .segment[aria-pressed=true]{background:var(--warm-selected);box-shadow:none}

/* ---- 构成主义：方角；分段控件同文档库的视图切换（发丝框，选中段是墨线框 + 底边一道朱红） ---- */
:root[data-cx=constructivist] .site-tile{border-radius:0;border:1.5px solid var(--cx-rule);background:none;font-family:var(--cx-display);font-size:10px}
:root[data-cx=constructivist] .switch-button{height:32px;padding:0 8px 0 4px;border-radius:0;border:1px solid var(--cx-hair-strong);background:var(--surface)}
:root[data-cx=constructivist] .switch-button:hover:not(:disabled){background:var(--control-hover)}
:root[data-cx=constructivist] .switch-button[aria-expanded=true]{border-color:var(--cx-rule);box-shadow:inset 0 0 0 .5px var(--cx-rule)}
:root[data-cx=constructivist] .switch-button .site-tile{border:0}
:root[data-cx=constructivist] .caret{border-left-width:4px;border-right-width:4px;border-top-width:5px;opacity:1}
:root[data-cx=constructivist] .assistant-menu{border-radius:0;border:1.5px solid var(--cx-rule);box-shadow:0 18px 36px -22px rgb(22 20 18 / .45)}
:root[data-cx=constructivist] .assistant-menu::before{content:'';position:absolute;left:-1.5px;top:-1.5px;width:9px;height:9px;background:var(--cx-red);pointer-events:none;z-index:2;transform-origin:0 0;animation:cx-pop 160ms var(--cx-ease) both}
:root[data-cx=constructivist] .assistant-menu button{border-radius:0;font-family:var(--cx-display);font-size:13px;letter-spacing:.02em}
:root[data-cx=constructivist] .assistant-menu .site-tile{border-color:var(--cx-hair-strong)}
:root[data-cx=constructivist] .assistant-menu hr{background:var(--cx-hair)}
:root[data-cx=constructivist] .assistant-menu [aria-checked=true]{background:var(--cx-hatch-ink) right top / 9px 100% no-repeat,var(--cx-block);color:var(--cx-block-ink);box-shadow:inset 4px 0 0 var(--cx-red)}
:root[data-cx=constructivist] .assistant-menu [aria-checked=true] .site-tile{border-color:currentColor}
:root[data-cx=constructivist] .assistant-menu [aria-checked=true] .checked{display:none}
:root[data-cx=constructivist] .strip{height:32px;gap:0;padding:0;border-radius:0;border:1px solid var(--cx-hair-strong);background:var(--surface)}
:root[data-cx=constructivist] .segment{width:30px;height:30px;border-radius:0;font-family:var(--cx-display);font-size:11px;font-weight:700;letter-spacing:.03em}
:root[data-cx=constructivist] .segment + .segment:not([aria-pressed=true]){box-shadow:inset 1px 0 0 var(--cx-hair)}
:root[data-cx=constructivist] .segment:hover:not([aria-pressed=true]){background:var(--control-hover)}
:root[data-cx=constructivist] .segment[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--cx-rule),inset 0 -5.5px 0 var(--cx-red)}
:root[data-cx=constructivist] .return-builtin{margin-right:0;box-shadow:none}
:root[data-cx=constructivist] .return-builtin::after{right:-1px;top:0;bottom:0;width:1.5px;background:var(--cx-rule);z-index:1}
@container ai-header (max-width: 300px){:root[data-cx=constructivist] .segment{width:27px}}
@media(prefers-reduced-motion:reduce){.caret{transition:none}:root[data-cx=constructivist] .assistant-menu::before{animation:none}}
</style>
