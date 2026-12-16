<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { assistantName, type Mode, type Site } from '../ai/web-assistant'
import { hasWebContent } from '../ai/web-session'
import type { WebState } from '../sdk/web-assistant'
import { bindWebviewLayout, type Box } from '../ui/webview-layout'
import AppIcon from './AppIcon.vue'
import AssistantSwitch from './AssistantSwitch.vue'
import SiteMark from './SiteMark.vue'

const props = defineProps<{ mode: Site; customUrl: string; draggable: boolean; phase: WebState['phase']; busy: boolean; hostLabel: string; uncovered: boolean }>()
const emit = defineEmits<{
  select: [mode: Mode]; grab: [event: PointerEvent]; close: []; retry: []; layout: [rect: Box | null]
}>()
const customHost = computed(() => URL.parse(props.customUrl)?.hostname ?? '')
const name = computed(() => assistantName(props.mode, customHost.value))
const hasContent = computed(() => hasWebContent(props.phase))
const slot = ref<HTMLElement>()
let detach: () => void
onMounted(() => { detach = bindWebviewLayout(slot.value!, box => emit('layout', box)) })
onBeforeUnmount(() => detach())
</script>

<template>
  <aside class="ai-pane web-pane" :data-phase="phase" :data-site="mode" :data-busy="busy || undefined" aria-label="AI 阅读助手">
    <!-- 这一栏就是内置助手那一栏：同一个面、同一条顶栏，网页是放在上面的一页，四周露出一圈底。
         网页槽本身是不带边框的矩形（原生网页按它的盒子定位）；加载的进度条画在顶栏下沿，原生网页盖不到。 -->
    <div class="web-frame">
      <header class="ai-header web-header" :class="{ draggable }" @pointerdown="emit('grab', $event)">
        <AssistantSwitch inline :mode="mode" :custom-host="customHost" @select="emit('select', $event)" />
        <span class="web-title">
          <strong class="web-name">{{ name }}</strong>
          <span v-if="hostLabel" class="web-host">{{ hostLabel }}</span>
        </span>
        <button type="button" class="header-button close-assistant" aria-label="关闭阅读助手" data-tip="关闭阅读助手" data-tip-above @pointerdown.stop @click="emit('close')"><AppIcon name="close" :size="15" /></button>
        <span class="web-progress" aria-hidden="true"><i /></span>
      </header>
      <div class="web-mount">
        <div ref="slot" class="web-slot">
          <div v-if="uncovered && !hasContent" class="placard">
            <span class="placard-tile" aria-hidden="true"><SiteMark :mode="mode" :size="52" /></span>
            <strong class="placard-name">{{ name }}</strong>
            <span v-if="phase === 'loading'" class="placard-track" aria-hidden="true"><i /></span>
            <div v-else class="failed">
              <p role="status">加载失败</p>
              <button type="button" class="frost-button retry" @click="emit('retry')"><AppIcon name="retry" :size="14" />重试</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped src="./assistant-shell.css"></style>
<style scoped src="./web-pane.css"></style>
