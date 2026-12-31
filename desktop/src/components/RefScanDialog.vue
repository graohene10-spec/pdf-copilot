<script setup lang="ts">
// 「用 LLM 识别书内引用？」确认框：还要扫的页数、模型、并发和估算的 token。由书内链接按钮的菜单项打开（scan.open()）。
import { nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { tokenText } from '../reader/ai-refscan'
import type { RefScan } from '../reader/ai-refscan-run'

const props = defineProps<{ scan: RefScan }>()
const box = ref<HTMLElement>()
let back: HTMLElement | null = null
// 打开时焦点放在「取消」上，关上后回到原来的控件（同 Antigravity 确认框）。
watch(() => props.scan.state.dialog, async open => {
  if (open) {
    back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    box.value?.querySelector<HTMLElement>('.dialog-actions button')?.focus({ preventScroll: true })
    return
  }
  if (back?.isConnected) back.focus({ preventScroll: true })
  back = null
})
// Esc 等于取消，Tab 只在两个按钮间转。
function keydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') { event.preventDefault(); props.scan.cancel(); return }
  if (event.key !== 'Tab') return
  const buttons = [...(box.value?.querySelectorAll<HTMLElement>('.dialog-actions button:not(:disabled)') || [])]
  const first = buttons[0], last = buttons.at(-1), now = document.activeElement
  if (event.shiftKey ? now === first || now === box.value : now === last) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div v-if="scan.state.dialog" class="dialog-backdrop" @click.self="scan.cancel()">
        <section ref="box" class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="ref-scan-title" aria-describedby="ref-scan-text" tabindex="-1" @keydown="keydown">
          <div class="dialog-icon ref-scan-badge"><AppIcon name="refscan" :size="24" /></div>
          <h2 id="ref-scan-title">用 LLM 识别书内引用？</h2>
          <div id="ref-scan-text">
            <p v-if="scan.state.counting">统计中…</p>
            <p v-else>还有 {{ scan.state.remaining }} 页 · {{ scan.state.model ? `${scan.state.model} · ` : '' }}同时 {{ scan.state.concurrency }} 个请求</p>
            <p :class="{ waiting: scan.state.counting }">预计约 {{ tokenText(scan.state.tokens) }} token，消耗较大。</p>
          </div>
          <div class="dialog-actions"><button type="button" @click="scan.cancel()">取消</button><button type="button" class="ref-scan-start" :disabled="scan.state.counting" @click="scan.start()">开始</button></div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ref-scan-badge { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); }
#ref-scan-text p + p { margin-top: 2px; }
/* 统计时第二行先占着位置，数完再出来，对话框不跳。 */
#ref-scan-text .waiting { visibility: hidden; }
.ref-scan-start { background-color: var(--accent-glass); background-image: var(--glass-tint-sheen); border-color: transparent; color: var(--accent-on); }
.ref-scan-start:hover:not(:disabled) { background-color: var(--accent-glass-hover); border-color: transparent; color: var(--accent-on); }
</style>
