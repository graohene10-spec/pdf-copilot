<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { limits, type ReadMode, type ReadOptions } from '../reader/auto-read'

const props = defineProps<{ mode: ReadMode; options: ReadOptions; presenting: boolean; shortcut?: string }>()
const emit = defineEmits<{ change: [value: Partial<ReadOptions>]; close: [] }>()
const box = ref<HTMLElement>()
const field = computed(() => props.mode === 'slide' ? 'speed' : 'interval')
const label = computed(() => props.mode === 'slide' ? '滑动速度' : '翻页间隔')
const value = computed(() => props.options[field.value])
function choose(mode: ReadMode) {
  emit('change', props.presenting ? { presenting: mode } : { reading: mode })
}
function update(event: Event) {
  const input = event.target as HTMLInputElement
  if (event.type === 'input' && !input.validity.valid) return
  if (Number.isFinite(input.valueAsNumber)) emit('change', { [field.value]: input.valueAsNumber })
  if (event.type === 'change') input.value = String(value.value)
}
function outside(event: Event) {
  const target = event.target
  if (!(target instanceof Element) || box.value?.contains(target) || target.closest('.pill-control')) return
  emit('close')
}
function dismiss() {
  box.value?.parentElement?.querySelector<HTMLElement>('.pill-control')?.focus({ preventScroll: true })
  emit('close')
}
const events = new AbortController()
onMounted(() => {
  const settings = { capture: true, signal: events.signal }
  document.addEventListener('pointerdown', outside, settings)
  document.addEventListener('focusin', outside, settings)
  box.value?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
})
onBeforeUnmount(() => events.abort())
</script>

<template>
  <section ref="box" class="auto-read-menu" role="dialog" aria-label="自动阅读设置" @keydown.stop @keydown.esc.prevent="dismiss" @contextmenu.prevent.stop>
    <header><strong>自动阅读</strong><kbd v-if="shortcut">{{ shortcut }}</kbd><button class="help" aria-label="自动阅读帮助" data-tip="左键或快捷键启停，右键设置。普通阅读和放映分别记住模式。">?</button></header>
    <div class="modes">
      <button type="button" :aria-pressed="mode === 'slide'" @click="choose('slide')">连续滑动</button>
      <button type="button" :aria-pressed="mode === 'page'" @click="choose('page')">定时翻页</button>
    </div>
    <div class="sample" aria-hidden="true">
      <template v-if="mode === 'slide'">
        <div class="ruler" :style="{ animationDuration: 80 / options.speed + 's' }"></div>
        <i class="pointer"></i>
      </template>
      <div v-else :key="options.interval" class="pages" :style="{ '--seconds': options.interval + 's' }">
        <i></i><i></i>
      </div>
    </div>
    <div class="amount">
      <span>{{ label }}</span>
      <input :key="field" type="number" :aria-label="label" :value="value" :min="limits[field][0]" :max="limits[field][1]" @input="update" @change="update" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
      <span>{{ mode === 'slide' ? '像素/秒' : '秒' }}</span>
    </div>
    <input class="speed" type="range" :aria-label="label + '滑块'" :min="limits[field][0]" :max="limits[field][1]" :value="value" @input="update" />
    <label><input type="checkbox" :checked="options.stopOnScroll" @change="emit('change', { stopOnScroll: ($event.target as HTMLInputElement).checked })" />手动滚动时停止</label>
  </section>
</template>

<style scoped>
.auto-read-menu {
  position:absolute; right:18px; bottom:54px; z-index:42; width:min(252px, 100cqw - 28px);
  max-height:calc(100% - 66px); overflow:auto; padding:14px; border:1px solid var(--line-strong);
  border-radius:var(--r-control); box-shadow:var(--shadow-2); background:var(--panel-solid);
  color:var(--surface-ink); font-size:13px; font-variant-numeric:tabular-nums;
}
header, .amount, label { display:flex; align-items:center; gap:7px; }
strong, .amount span:first-child { margin-right:auto; }
kbd { font:inherit; font-size:11px; color:var(--surface-secondary); }
.help { background:none; border:1px solid var(--line-strong); color:inherit; width:19px; height:19px; padding:0; border-radius:50%; font-size:12px; }
.modes { display:flex; gap:3px; margin:12px 0; padding:3px; background:var(--fill-1); border-radius:var(--r-control); }
.modes button { flex:1; padding:5px 0; background:none; color:inherit; border:0; font-size:12px; border-radius:var(--r-control); }
.modes button[aria-pressed=true] { background:var(--surface); box-shadow:0 1px 4px #0002; font-weight:600; }
.amount input { width:62px; padding:3px 5px; font:inherit; text-align:right; }
.speed { display:block; padding:0; width:100%; margin:9px 0 13px; cursor:pointer; }
input { accent-color:var(--accent); }
label { border-top:1px solid var(--line); padding-top:10px; cursor:pointer; }
label input { margin:0; }
.sample { position:relative; overflow:hidden; height:78px; background:var(--fill-1); border-radius:var(--r-control); margin-bottom:12px; }
.ruler {
  position:absolute; top:0; left:50%; width:32px; height:160px; border-left:1px solid var(--surface-secondary);
  background:linear-gradient(currentColor 1px,transparent 1px) 0 0/100% 40px repeat-y,
    linear-gradient(currentColor 1px,transparent 1px) 0 0/45% 10px repeat-y;
  color:var(--surface-secondary); animation:ruler linear infinite;
}
@keyframes ruler { to { transform:translateY(-80px) } }
.pointer { position:absolute; right:calc(50% + 4px); top:calc(50% - 5px); border-left:9px solid var(--accent); border-block:5px solid transparent; }
.pages { position:absolute; width:46px; height:54px; top:11px; left:calc(50% - 23px); }
.pages i { position:absolute; inset:0; background:var(--surface); border:1px solid var(--line-strong); box-shadow:0 2px 4px #0001; }
.pages i::after { content:''; position:absolute; inset:9px 7px; background:repeating-linear-gradient(var(--line-strong) 0 2px, transparent 2px 8px); }
.pages i:first-child { transform:translate(5px,3px); }
.pages i:last-child { animation:sheet var(--seconds) infinite; }
.pages::after { content:''; position:absolute; bottom:-9px; left:-29px; width:104px; height:2px; background:var(--accent); transform-origin:left; animation:elapsed var(--seconds) linear infinite; }
@keyframes sheet { 0%,100% { transform:translateY(0); opacity:1 } 94% { transform:translateY(0); opacity:1 } 98% { transform:translateY(-14px); opacity:0 } }
@keyframes elapsed { from { transform:scaleX(0) } to { transform:scaleX(1) } }
</style>
