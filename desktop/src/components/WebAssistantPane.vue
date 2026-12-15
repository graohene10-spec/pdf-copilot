<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { assistantName, type Mode, type Site } from '../ai/web-assistant'
import { hasWebContent } from '../ai/web-session'
import type { WebState } from '../sdk/web-assistant'
import { bindWebviewLayout, type Box } from '../ui/webview-layout'
import AppIcon from './AppIcon.vue'
import AssistantSwitch from './AssistantSwitch.vue'

const props = defineProps<{ mode: Site; customUrl: string; draggable: boolean; phase: WebState['phase']; hostLabel: string; uncovered: boolean }>()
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
  <aside class="ai-pane web-pane" :data-phase="phase" aria-label="AI 阅读助手">
    <header class="ai-header" :class="{ draggable }" @pointerdown="emit('grab', $event)">
      <span class="spacer">
        <span class="web-title">
          <strong class="web-name">{{ name }}</strong>
          <span v-if="hostLabel" class="web-host">{{ hostLabel }}</span>
        </span>
      </span>
      <AssistantSwitch inline :mode="mode" :custom-host="customHost" @select="emit('select', $event)" />
      <button type="button" class="header-button close-assistant" aria-label="关闭阅读助手" data-tip="关闭阅读助手" data-tip-above @pointerdown.stop @click="emit('close')"><AppIcon name="close" :size="15" /></button>
    </header>
    <div ref="slot" class="web-slot" :class="{ 'has-content': hasContent }">
      <div v-if="uncovered && !hasContent" class="placard">
        <span class="placard-tile" aria-hidden="true">
          <AppIcon v-if="mode === 'custom'" name="web" :size="28" />
          <template v-else>{{ name.slice(0, 2) }}</template>
        </span>
        <strong class="placard-name">{{ name }}</strong>
        <span v-if="phase === 'loading'" class="placard-track" aria-hidden="true"><i /></span>
        <div v-else class="failed">
          <p role="status">加载失败</p>
          <button type="button" class="frost-button retry" @click="emit('retry')"><AppIcon name="retry" :size="14" />重试</button>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped src="./assistant-shell.css"></style>
<style scoped>
.spacer{flex:1;min-width:0;height:100%;display:flex;align-items:center;padding-left:2px}
.web-title{display:flex;flex-direction:column;justify-content:center;gap:2px;min-width:0;max-width:100%;user-select:none;cursor:inherit}
.web-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:3px;font-size:14px;font-weight:700;letter-spacing:.1px;color:var(--ink)}
.web-host{color:var(--muted);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;user-select:none}

/* 槽：方块和站名落在上方约三分之一处（不是正中），失败时下面多出的文字和按钮不把它们顶走。 */
.web-slot{position:relative;flex:1;min-height:0;margin:8px;border-radius:0;background:none;display:grid;grid-template-rows:34fr auto 66fr;justify-items:center}
.placard{grid-row:2;position:relative;display:grid;grid-template-columns:minmax(0,1fr);justify-items:center;width:100%;min-width:0;animation:zg-fade-in var(--dur-2) var(--ease-out) both}
.placard-tile{display:grid;place-items:center;width:64px;height:64px;border-radius:18px;border:1px solid var(--hairline);background:var(--frost);font:700 22px/1 var(--font-ui);letter-spacing:-.02em;color:var(--ink)}
.placard-name{margin-top:16px;max-width:calc(100% - 40px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:17px;font-weight:700;letter-spacing:.2px;color:var(--ink)}
.placard-track,.failed{position:absolute;left:50%;top:calc(100% + 20px);translate:-50% 0}
.placard-track{--track-width:84px;width:var(--track-width);height:2px;border-radius:2px;background:var(--hairline);animation:zg-fade-in var(--dur-3) var(--ease-out) 300ms both}
.placard-track i{position:absolute;left:0;top:0;width:24px;height:100%;border-radius:inherit;background:var(--accent);animation:web-shuttle 1.3s cubic-bezier(.6,0,.4,1) infinite alternate}
@keyframes web-shuttle{to{transform:translateX(calc(var(--track-width) - 100%))}}
.failed{display:grid;justify-items:center;gap:14px;width:max-content;top:calc(100% + 14px)}
.failed p{margin:0;font-size:13px;color:var(--secondary)}
.web-pane[data-phase=failed] .placard-tile{border-style:dashed;background:none;color:var(--muted)}

/* ---- 铅笔草稿 ---- */
:root[data-style=sketch] .placard-tile{border:1.6px solid var(--pencil);border-radius:8px 12px 9px 11px / 11px 8px 12px 9px;background:transparent;font-family:var(--font-hand-input);font-weight:400;font-size:26px;rotate:-2deg}
/* 同手写标签，给伸出字框的笔画留出裁切余量。 */
:root[data-style=sketch] .web-name,
:root[data-style=sketch] .placard-name{min-width:0;overflow:clip;overflow-clip-margin:.45em}
@container ai-header (max-width: 218px){
  :root[data-style=sketch] .web-name{overflow:hidden}
}
:root[data-style=sketch] .placard-name{font-size:22px;padding-left:6px}
:root[data-style=sketch] .placard-track{background:color-mix(in srgb,var(--pencil) 35%,transparent)}
:root[data-style=sketch] .placard-track i{background:var(--red-pencil,var(--accent))}

/* ---- 暖色极简 ---- */
:root[data-style=warm]:not([data-cx]) .placard-tile{border-radius:14px;border-color:var(--warm-rule);background:transparent}

/* ---- 构成主义 ----
   槽：没有网页时是一道虚线的空位（同侧栏「还没有书签」的虚线），网页出来后虚线换成一道发丝实线，像贴在纸上的一页。
   方块：墨黑方块、底边一道朱红；站名用粗黑体；细轨是一道墨线，上面一块朱红方块来回走。
   失败：方块变成虚线空位、右上角压一块朱红；下面一行「加载失败」和左边一道朱红的「重试」。 */
:root[data-cx=constructivist] .web-name{font-family:var(--cx-display);font-size:15px;letter-spacing:.03em}
:root[data-cx=constructivist] .web-host{font-family:var(--cx-display);letter-spacing:.02em;color:var(--secondary)}
:root[data-cx=constructivist] .web-host::before{content:'';display:inline-block;width:5px;height:7px;margin-right:5px;vertical-align:.5px;background:var(--cx-red);clip-path:polygon(0 0,100% 50%,0 100%)}
:root[data-cx=constructivist] .web-slot{outline:1px dashed var(--cx-hair-strong)}
:root[data-cx=constructivist] .web-slot.has-content{outline:1px solid var(--cx-hair)}
:root[data-cx=constructivist] .placard-tile{width:72px;height:72px;padding-bottom:6px;border:0;border-radius:0;background:var(--cx-block);box-shadow:inset 0 -7px 0 var(--cx-red);color:var(--cx-block-ink);font:700 26px/1 var(--cx-display);letter-spacing:.02em}
:root[data-cx=constructivist] .placard-name{margin-top:18px;font:700 22px/1.15 var(--cx-display);letter-spacing:.04em}
:root[data-cx=constructivist] .placard-track{top:calc(100% + 22px);--track-width:96px;height:7px;border-radius:0;background:linear-gradient(var(--cx-rule),var(--cx-rule)) 0 50% / 100% 1.5px no-repeat}
:root[data-cx=constructivist] .placard-track i{width:7px;border-radius:0;background:var(--cx-red)}
:root[data-cx=constructivist] .web-pane[data-phase=failed] .placard-tile{position:relative;background:none;box-shadow:none;border:1.5px dashed var(--cx-hair-strong);color:var(--muted)}
:root[data-cx=constructivist] .web-pane[data-phase=failed] .placard-tile::after{content:'';position:absolute;right:-7px;top:-7px;width:12px;height:12px;background:var(--cx-red)}
:root[data-cx=constructivist] .failed{top:calc(100% + 16px)}
:root[data-cx=constructivist] .failed p{font-family:var(--cx-display);font-size:13.5px;letter-spacing:.06em;color:var(--secondary)}
:root[data-cx=constructivist] .retry{height:32px;padding:0 14px 0 16px;border-radius:0;border:1.5px solid var(--cx-rule);background:var(--surface);box-shadow:inset 4px 0 0 var(--cx-red);font-family:var(--cx-display);font-size:13px;letter-spacing:.04em}
:root[data-cx=constructivist] .retry:hover:not(:disabled){background:var(--control-hover)}

@media(prefers-reduced-motion:reduce){
  .placard,.placard-track{animation:none}
  .placard-track i{animation:none;left:50%;transform:translateX(-50%)}
}
@media(forced-colors:active){
  .placard-track i{border:1px solid Highlight}
  :root[data-cx=constructivist] .placard-tile{border:1px solid CanvasText}
}
</style>
