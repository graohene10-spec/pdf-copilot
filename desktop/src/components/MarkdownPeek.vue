<script setup lang="ts">
// Markdown 书内链接的预览：外框和 PDF 的一样（PeekFrame），里面是被引的那一块和它后面几块的副本，目标在最上面，可以往下滚。
// 字比正文小一点，按卡片的宽度重新折行；底色、字色跟着应用的主题和风格走（和正文的纸一样）。
// 副本里去掉所有 id（免得和正文里的标题撞上，影响跳转）、助手的释义、手写标记；链接在这里只是字，点哪儿都是跳过去。
import { computed, onMounted, ref } from 'vue'
import PeekFrame from './PeekFrame.vue'
import type { PeekDock } from '../reader/peek-follow'

/** source：被引的那一块（正文里的元素）；没有（查看源码时）就先空着，hidden 藏起来。
 *  scroll：切走再切回来、或正文重画后重新挂上时，带着原来滚到的位置；给了它就回到那里，也不再播弹出动画。
 *  dock / anchor / layer / em：钉住后跟着正文走用的（锚是链接所在的那一块，em 是正文一个字现在的大小），原样交给 PeekFrame。 */
const props = defineProps<{ source?: HTMLElement; label: string; fontSize: number; left: number; top: number; width: number; height: number; pinned: boolean; hidden?: boolean; scroll?: number; dock?: PeekDock; anchor?: HTMLElement; layer?: HTMLElement | null; em?: number }>()
const emit = defineEmits<{ go: []; pin: []; close: []; enter: []; leave: []; move: [left: number, top: number]; scroll: [top: number] }>()
const restored = props.scroll !== undefined
const frame = ref<InstanceType<typeof PeekFrame>>()
const scroller = computed(() => frame.value?.scroller)

// 目标所在的那一个顶层块之后再带上几块，字数够了就停：往下滚能接着看，又不至于把整篇抄一遍。
const MORE = 10, CHARS = 4000
const TOP = '.markdown-paper > div > *'
/** 下一个顶层块：长文分组排版时跨到下一组里去。 */
function following(block: Element) {
  return block.nextElementSibling || block.parentElement?.nextElementSibling?.firstElementChild || null
}
function excerpt(target: HTMLElement) {
  const top = target.closest(TOP) || target
  let last: Element = top, chars = top.textContent?.length || 0
  for (let next = following(top), count = 0; next && count < MORE && chars < CHARS; next = following(next)) {
    if (next.classList.contains('explain-host')) continue
    last = next; count++; chars += next.textContent?.length || 0
  }
  // 从目标那一块起截到最后一块：目标套在列表、引用块、表格里时，外面那几层只带上截到的部分。
  const range = document.createRange()
  range.setStartBefore(target); range.setEndAfter(last)
  const copy = range.cloneContents()
  for (const node of copy.querySelectorAll('.explain-host, .ink-layer, .citation-highlight, script, style')) node.remove()
  for (const node of copy.querySelectorAll('*')) {
    for (const name of ['id', 'tabindex', 'href', 'title', 'target', 'data-local-link', 'data-source-line', 'data-sec', 'data-sec-art']) node.removeAttribute(name)
    if (node.classList.contains('md-ref-link')) { node.removeAttribute('class'); node.removeAttribute('role'); node.removeAttribute('aria-label') }
    node.classList.remove('source-highlight')
  }
  for (const input of copy.querySelectorAll('input')) input.disabled = true
  return copy
}

onMounted(() => {
  const box = scroller.value
  if (!box || !props.source?.isConnected) return
  const paper = document.createElement('div')
  paper.className = 'markdown-paper md-peek-paper'
  paper.style.fontSize = `${props.fontSize}px`
  paper.append(excerpt(props.source))
  // 目标贴着上沿：一路往里的第一个元素都不留上边距。
  for (let first = paper.firstElementChild as HTMLElement | null; first; first = first.firstElementChild as HTMLElement | null) first.style.marginTop = '0'
  box.append(paper)
  box.scrollTop = props.scroll ?? 0
  emit('scroll', box.scrollTop)
})
</script>

<template>
  <PeekFrame ref="frame" class="md-peek" :title="label" :go-label="`跳到${label}`" :left="left" :top="top" :width="width" :height="height" :pinned="pinned" :hidden="hidden" :restored="restored" :dock="dock" :anchor="anchor" :layer="layer" :em="em" follow-name="跟随正文" @go="emit('go')" @pin="emit('pin')" @close="emit('close')" @enter="emit('enter')" @leave="emit('leave')" @move="(x, y) => emit('move', x, y)" @scroll="value => emit('scroll', value)" />
</template>

<style scoped>
/* 外框的样子在 PeekFrame 里；滚动区不铺 PDF 那样的白纸，露出外框的底色（应用自己的纸色）。 */
/* 副本套着正文的排版（.markdown-paper），但不要那张纸本身：没有边框、影子、宽度限制，内边距小一些；字不能选，点哪儿都是跳过去。 */
.md-peek :deep(.md-peek-paper) { max-width: none; margin: 0; padding: 8px 14px 14px; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; background: none !important; line-height: 1.65; overflow-x: hidden; -webkit-user-select: none; user-select: none; }
/* 构成主义给正文的纸画的页眉页脚、大节号和节旁的配图，在卡片里都不画。 */
.md-peek :deep(.md-peek-paper::before), .md-peek :deep(.md-peek-paper::after),
.md-peek :deep(.md-peek-paper :is(h1, h2, h3, h4, h5, h6)::before), .md-peek :deep(.md-peek-paper :is(h1, h2, h3, h4, h5, h6)::after) { content: none !important; }
</style>
