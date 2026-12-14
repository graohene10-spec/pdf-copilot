<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Mode, Site } from '../ai/web-assistant'
import type { WebState } from '../sdk/web-assistant'
import { bindWebviewLayout, type Box } from '../ui/webview-layout'
import AppIcon from './AppIcon.vue'
import AssistantSwitch from './AssistantSwitch.vue'
import GeoLoader from './GeoLoader.vue'

defineProps<{ mode: Site; draggable: boolean; phase: WebState['phase']; hostLabel: string; uncovered: boolean }>()
const emit = defineEmits<{
  select: [mode: Mode]; grab: [event: PointerEvent]; close: []; retry: []; layout: [rect: Box | null]
}>()
const slot = ref<HTMLElement>()
let detach: () => void
onMounted(() => { detach = bindWebviewLayout(slot.value!, box => emit('layout', box)) })
onBeforeUnmount(() => detach())
</script>

<template>
  <aside class="ai-pane web-pane" aria-label="AI 阅读助手">
    <header class="ai-header" :class="{ draggable }" @pointerdown="emit('grab', $event)">
      <button type="button" class="header-button return-builtin" aria-label="返回内置助手" data-tip="返回内置助手" @pointerdown.stop @click="emit('select', 'builtin')"><AppIcon name="arrow" :size="16" /></button>
      <AssistantSwitch :mode="mode" @select="emit('select', $event)" />
      <span class="spacer"><span v-if="hostLabel" class="web-host">{{ hostLabel }}</span></span>
      <button type="button" class="header-button close-assistant" aria-label="关闭阅读助手" data-tip="关闭阅读助手" @pointerdown.stop @click="emit('close')"><AppIcon name="close" :size="15" /></button>
    </header>
    <div ref="slot" class="web-slot">
      <div v-if="uncovered && phase === 'loading'" class="loading"><GeoLoader :size="40" /></div>
      <div v-if="uncovered && phase === 'failed'" class="failed">
        <p role="status">加载失败</p>
        <button type="button" class="frost-button" @click="emit('retry')"><AppIcon name="retry" :size="14" />重试</button>
      </div>
    </div>
  </aside>
</template>

<style scoped src="./assistant-shell.css"></style>
<style scoped>
.spacer{flex:1;min-width:0;height:100%;display:flex;align-items:center}
.web-host{color:var(--secondary);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;user-select:none}
.web-slot{position:relative;flex:1;min-height:0;margin:8px;border-radius:0;background:none;display:grid;place-items:center}
.loading{animation:zg-fade-in var(--dur-3) var(--ease-out) 400ms both}
.failed{display:grid;justify-items:center;gap:12px}
.failed p{margin:0;font-size:13px;color:var(--secondary)}
:root[data-cx=constructivist] .frost-button{border-radius:0}
@media(prefers-reduced-motion:reduce){.loading{animation:none}}
</style>
