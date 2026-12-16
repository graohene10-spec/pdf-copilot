<script setup lang="ts">
// 一个阅读助手的图标：四家网页助手用官方标志（ai/site-marks.ts），自定义网址是地球，内置助手是应用自己的星芒。
// 颜色：默认用标志自己的颜色；外层设了 --site-mark-ink（连同 --site-mark-paint:0）时整套改用那一种墨色。
// 黑色的标志（ChatGPT）在深色底上用白色版：外层用 --site-mark-black 告诉它底是深是浅。选中与否不改标志的颜色。
import { computed } from 'vue'
import { SITE_MARKS, hasSiteMark } from '../ai/site-marks'
import type { Mode } from '../ai/web-assistant'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{ mode: Mode; size?: number }>(), { size: 18 })
const mark = computed(() => hasSiteMark(props.mode) ? SITE_MARKS[props.mode] : null)
const own = computed(() => mark.value?.onDark ? `var(--site-mark-black, ${mark.value.color})` : mark.value?.color)
</script>

<template>
  <svg v-if="mark" class="site-mark" :class="{ painted: mark.paint }" :data-site="mode" :width="size" :height="size" :viewBox="mark.box" :style="{ '--own': own }" aria-hidden="true">
    <image v-if="mark.paint" :href="mark.paint.src" :width="mark.paint.size" :height="mark.paint.size" />
    <path :d="mark.d" />
  </svg>
  <AppIcon v-else class="site-mark plain" :name="mode === 'custom' ? 'web' : 'sparkle'" :size="size" />
</template>

<!-- 底是深是浅、这种风格用不用标志自己的颜色，都在这里定（不带 scoped：变量要落在外层）。 -->
<style>
:root{--site-mark-black:#000}
:root[data-theme=dark]{--site-mark-black:#fff}
.ai-pane[data-glass-ink=light]{--site-mark-black:#fff}
.ai-pane[data-glass-ink=dark]{--site-mark-black:#000}
/* 网页槽是实底，里面的标志跟主题走，不跟玻璃的墨色走。 */
.web-slot{--site-mark-black:#000}
:root[data-theme=dark] .web-slot{--site-mark-black:#fff}
/* 构成主义只有墨黑和朱红两种颜色：整套标志用墨色。 */
:root[data-cx=constructivist]{--site-mark-ink:currentColor;--site-mark-paint:0}
</style>
<style scoped>
.site-mark{display:block;flex:none}
.site-mark path{fill:var(--site-mark-ink,var(--own))}
/* 颜色是一张渐变图的标志：彩色时显示原图，改用墨色时换成同一个外形的路径。 */
.site-mark.painted image{opacity:var(--site-mark-paint,1)}
.site-mark.painted path{opacity:calc(1 - var(--site-mark-paint,1))}
@media(forced-colors:active){
  .site-mark[data-site] path{fill:CanvasText;opacity:1}
  .site-mark.painted image{display:none}
}
</style>
