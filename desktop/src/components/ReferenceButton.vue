<script setup lang="ts">
// 书内链接：工具条上的按钮兼状态灯。空心框是未识别，进度环加百分比是识别中，实心框是已识别，置灰是没有文字层；
// 右上角的小点是识别规则更新了（旧链接照常用）。点开一个小菜单：第一行是状态，下面是识别 / 重新识别（识别中是停止），
// 以及「LLM识别」：ai 是 AI 识别的进度（用得上才给）。LLM 正在扫时按钮上的进度环跟着它走，菜单里这一项换成「暂停」；扫完了这一项收起，状态下面一行小字写明 LLM 扫过几页。
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { refAiNote, refLook, refStatusText, refTip, type AiScanState, type RefState } from '../reader/reference-status'

const props = defineProps<{ state: RefState; ai?: AiScanState | null; disabled?: boolean; modelDefault?: boolean; modelCount?: number | null; usingModel?: boolean }>()
const emit = defineEmits<{ start: [model?: boolean]; stop: []; ai: []; pause: [] }>()
// Markdown 只有原有的识别项。PDF 默认方式排在最前并获得键盘焦点。
const methods = computed(() => props.modelCount === undefined ? [false] : props.modelDefault ? [true, false] : [false, true])
const open = ref(false)
const host = ref<HTMLElement>(), panel = ref<HTMLElement>(), button = ref<HTMLButtonElement>()
const at = ref({ left: 0, top: 0 })
const tip = computed(() => refTip(props.state, props.ai))
const look = computed(() => refLook(props.state, props.ai))
const indexing = computed(() => look.value.phase === 'indexing')
const scanning = computed(() => props.ai?.status === 'scanning')
const stale = computed(() => props.state.stale && !indexing.value)
const mask = `ref-mask-${useId()}`
const RING = 2 * Math.PI * 8

// 工具条会裁掉溢出的内容：菜单挂到 body 上，摆在按钮正下方。
function toggle() {
  const box = host.value?.getBoundingClientRect()
  if (box) at.value = { left: Math.max(124, Math.min(window.innerWidth - 124, box.left + box.width / 2)), top: box.bottom + 8 }
  open.value = !open.value
}
function outside(event: PointerEvent) { const target = event.target as Node; if (!host.value?.contains(target) && !panel.value?.contains(target)) open.value = false }
// 菜单开着时 Esc 在哪儿按都先收起它，焦点回到按钮上。
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault(); event.stopPropagation()
  open.value = false; button.value?.focus({ preventScroll: true })
}
function unlisten() { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true) }
watch(open, async value => {
  if (!value) return unlisten()
  document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true)
  await nextTick()
  panel.value?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
})
onBeforeUnmount(unlisten)
</script>

<template>
  <div ref="host" class="ref-button-host">
    <button ref="button" type="button" class="quiet-button ref-button" :class="[look.phase, { active: open }]" aria-haspopup="dialog" :aria-expanded="open" :aria-label="tip" :data-tip="open ? undefined : tip" :disabled="disabled" @click="toggle">
      <svg v-if="indexing" class="ref-ring" viewBox="0 0 20 20" width="17" height="17" aria-hidden="true"><circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="8" :stroke-dasharray="`${RING * look.percent / 100} ${RING}`" /></svg>
      <svg v-else viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
        <template v-if="look.phase === 'done'">
          <mask :id="mask"><rect width="24" height="24" fill="#fff" /><g stroke="#000" stroke-width="1.9"><rect x="5.6" y="10.6" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 10.4 13.3)" /><rect x="8.8" y="8" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 13.6 10.7)" /></g></mask>
          <rect x="3.2" y="3.2" width="17.6" height="17.6" rx="4.6" fill="currentColor" :mask="`url(#${mask})`" />
        </template>
        <g v-else stroke="currentColor" stroke-width="1.65"><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.2" /><g><rect x="5.6" y="10.6" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 10.4 13.3)" /><rect x="8.8" y="8" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 13.6 10.7)" /></g></g>
      </svg>
      <span v-if="indexing" class="ref-percent">{{ look.percent }}%</span>
      <i v-if="stale" class="ref-dot" aria-hidden="true" />
    </button>
    <Teleport to="body"><Transition name="history-pop">
      <div v-if="open" ref="panel" class="ref-menu" role="dialog" aria-label="书内链接" :style="{ left: `${at.left}px`, top: `${at.top}px` }">
        <p class="ref-menu-status">{{ refStatusText(state, ai) }}</p>
        <p v-if="usingModel" class="ref-menu-note">规则 + 本地机器学习 v4.8</p>
        <p v-else-if="!indexing && modelCount != null" class="ref-menu-note">本地模型 v4.8 新增或修正 {{ modelCount }} 处</p>
        <p v-if="refAiNote(ai)" class="ref-menu-note">{{ refAiNote(ai) }}</p>
        <p v-if="stale" class="ref-menu-note">识别规则已更新，可以重新识别</p>
        <button v-if="state.phase === 'indexing'" type="button" @click="open = false; emit('stop')"><AppIcon name="stop" :size="15" />停止</button>
        <template v-else>
          <button v-for="model in methods" :key="String(model)" type="button" :disabled="scanning"
            :title="model ? '用本地模型补充引用，并按章节区分重复编号' : '使用现有规则'"
            @click="open = false; emit('start', model)">
            <AppIcon :name="model ? 'mathlink' : state.phase === 'none' ? 'search' : 'retry'" :size="15" />
            {{ model ? '识别模型 v4.8' : state.phase === 'none' ? '识别' : '重新识别' }}
            <small v-if="methods.length > 1 && model === modelDefault" class="ref-default">默认</small>
          </button>
        </template>
        <button v-if="scanning" type="button" @click="open = false; emit('pause')"><AppIcon name="pause" :size="15" />暂停</button>
        <!-- 确认框关上后焦点回到按钮上。 -->
        <button v-else-if="ai && ai.status !== 'done' && state.phase !== 'textless'" type="button" :disabled="indexing" @click="open = false; button?.focus({ preventScroll: true }); emit('ai')"><AppIcon name="sparkle" :size="15" />LLM识别</button>
      </div>
    </Transition></Teleport>
  </div>
</template>

<style scoped>
.ref-button-host { position: relative; display: flex; }
.ref-default { margin-left: auto; font-size: 11px; color: var(--surface-muted); }
.ref-button { position: relative; gap: 5px; padding-inline: 9px; }
.ref-button svg { flex: none; fill: none; stroke-linecap: round; stroke-linejoin: round; }
.ref-button.textless svg { opacity: .4; }
.ref-ring circle { fill: none; stroke-width: 2.2; }
.ref-ring circle:first-child { stroke: color-mix(in srgb, currentColor 18%, transparent); }
.ref-ring circle:last-child { stroke: var(--accent); stroke-linecap: round; transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dasharray var(--dur-1) linear; }
.ref-percent { min-width: 3.2ch; font-size: 11.5px; font-variant-numeric: tabular-nums; text-align: right; }
.ref-dot { position: absolute; top: 6px; right: 5px; width: 7px; height: 7px; border: 1.5px solid var(--surface); border-radius: 50%; background: var(--accent); }
.ref-menu { position: fixed; z-index: 120; width: 232px; padding: 12px 6px 6px; border: 1px solid var(--line-soft); border-radius: var(--r-lg); background: var(--surface); color: var(--surface-ink); box-shadow: 0 18px 44px -18px rgb(0 0 0 / .32), 0 2px 6px rgb(0 0 0 / .06); transform: translateX(-50%); transform-origin: 50% 0; }
.ref-menu-status { margin: 0 10px 8px; font-size: 13px; font-weight: 600; }
.ref-menu-note { margin: -4px 10px 8px; color: var(--surface-muted); font-size: 11.5px; }
.ref-menu button { display: flex; justify-content: flex-start; align-items: center; gap: 10px; width: 100%; height: 32px; padding: 0 10px; border: 0; border-radius: var(--r-sm); background: none; box-shadow: none; color: inherit; font-size: 12.5px; }
.ref-menu button:hover:not(:disabled), .ref-menu button:focus-visible { background: color-mix(in srgb, var(--surface-ink) 8%, transparent); outline: none; }
.ref-menu button svg { color: var(--surface-muted); }
</style>
