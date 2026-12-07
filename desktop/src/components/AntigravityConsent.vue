<script setup lang="ts">
// 「使用 Antigravity」确认框（见 ai/antigravity-consent.ts），和文档库里的确认框同一个样子。
import { nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { ANTIGRAVITY_RISK, answerConsent, consent } from '../ai/antigravity-consent'

const box = ref<HTMLElement>()
let back: HTMLElement | null = null
// 打开时焦点放在「取消」上，关上后回到原来的控件。
watch(() => consent.open, async open => {
  if (open) {
    back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    box.value?.querySelector<HTMLElement>('.dialog-actions button')?.focus({ preventScroll: true })
    return
  }
  if (back?.isConnected) back.focus({ preventScroll: true })
  back = null
})
// 按键不往外传（不会关掉后面的设置窗口）；Esc 等于取消，Tab 只在两个按钮间转。
function keydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') { event.preventDefault(); answerConsent(false); return }
  if (event.key !== 'Tab') return
  const buttons = [...(box.value?.querySelectorAll<HTMLElement>('.dialog-actions button') || [])]
  const first = buttons[0], last = buttons.at(-1), now = document.activeElement
  if (event.shiftKey ? now === first || now === box.value : now === last) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
}
</script>

<template>
  <Transition name="dialog">
    <div v-if="consent.open" class="dialog-backdrop" data-antigravity-consent @click.self="answerConsent(false)">
      <section ref="box" class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="antigravity-consent-title" aria-describedby="antigravity-consent-text" tabindex="-1" @keydown="keydown">
        <div class="dialog-icon"><AppIcon name="alert" :size="24" /></div>
        <h2 id="antigravity-consent-title">使用 Antigravity</h2>
        <p id="antigravity-consent-text">{{ ANTIGRAVITY_RISK }}</p>
        <div class="dialog-actions"><button type="button" @click="answerConsent(false)">取消</button><button type="button" class="danger-button" @click="answerConsent(true)">继续使用</button></div>
      </section>
    </div>
  </Transition>
</template>
