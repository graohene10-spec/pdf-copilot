import { computed, onBeforeUnmount, ref, type Ref } from 'vue'
import type { AppearancePreferences } from '../settings/model'
import { nudgeGlassMotion } from '../ui/glass-motion'
import { mountIntelligentUi } from './intelligent-ui'
import { readableLearning } from './learning'
import { normalizeLearning } from './learning-normalize'
import { renderMarkdown, renderDiagrams } from './render'
import { summaryChat } from './summary'
import type { ChatState, Message } from './workspace'

type AnswerRenderingInputs = {
  state: Ref<ChatState>
  messages: Ref<Message[]>
  effectiveAppearance: Ref<AppearancePreferences>
  busy: Ref<boolean>
  jump: (source: Message['sources'][number]) => void
  send: (text: string) => void
  toggleDraft: (conversationId: string) => void
}

export function useAnswerRendering({ state, messages, effectiveAppearance, busy, jump, send, toggleDraft }: AnswerRenderingInputs) {
  const dark = computed(() => document.documentElement.dataset.theme === 'dark' || effectiveAppearance.value.theme === 'dark')
  const renderTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()
  // 滚动、导航条刷新等也会触发指令更新；只有回答本身变了才重绘，图示不会反复重画。
  const renderedKeys = new WeakMap<HTMLElement, string>()
  const uiStyle = computed(() => effectiveAppearance.value.style === 'crystal' ? 'glass' : effectiveAppearance.value.style)
  const answerKey = (message: Message) => `${message.content.length}:${message.content.slice(-24)}:${message.finishedAt || 0}:${message.sources.length}:${dark.value}:${uiStyle.value}`
  function renderAnswer(element: HTMLElement, message: Message) {
    // 读者正在这条还在写的回答里划选：先不重画（重画会把选区冲掉），选完或答完再补上。
    const picking = window.getSelection()
    if (!message.finishedAt && renderedKeys.has(element) && picking && !picking.isCollapsed && picking.anchorNode && element.contains(picking.anchorNode)) return
    renderedKeys.set(element, answerKey(message))
    // 读者点开的折叠段落：回答重画（还在写、换主题）后保持原样。
    const unfolded = [...element.querySelectorAll('details')].map(item => item.open)
    // 总结对话：文档正文在草稿面板里，这里只留一枚小牌子。
    // 学习对话还在写时，最后一行若是刚起头的围栏（``` 或 ```learn-q），先不画：不然会闪出一个空代码框。
    element.innerHTML = renderMarkdown(state.value.summary ? summaryChat(message.content) : state.value.learning ? normalizeLearning(message.finishedAt ? message.content : message.content.replace(/(^|\n) {0,3}`{1,3}[\w-]*$/, '$1')) : message.content, message.finishedAt ? message : undefined)
    // 读者让它调整大纲时，回答可能只有一张路线图：补一句，免得大纲收起时什么回应都看不到。
    if (state.value.learning && message.finishedAt && !element.textContent?.trim() && /```learn-plan/i.test(message.content)) element.textContent = '大纲已更新。'
    if (unfolded.includes(true)) element.querySelectorAll('details').forEach((item, index) => { if (unfolded[index]) item.open = true })
    // 模型有时引用前几轮回答里的来源，甚至写出不存在的编号：先在整场对话的来源里找，找不到就把编号去掉，绝不把 [S…] 原样留在正文里。
    if (/[[【]\s*S[a-zA-Z0-9]+-/.test(element.textContent || '')) {
      const sourceMap = new Map([...messages.value.flatMap(item => item.sources || []), ...message.sources].map(source => [source.sourceId, source]))
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), nodes: Node[] = []
      while (walker.nextNode()) if (!(walker.currentNode.parentElement?.closest('pre,code,.katex,button'))) nodes.push(walker.currentNode)
      for (const node of nodes) {
        // 一对方括号里可以有一个或多个编号：[S12ab-3]、[S12ab-3, S12ab-4]。
        const text = node.textContent || '', pattern = /\s?[\[【]\s*(S[a-zA-Z0-9]+-\d+(?:\s*[,，、;；]\s*S[a-zA-Z0-9]+-\d+)*)\s*[\]】]/g, fragment = document.createDocumentFragment()
        let match: RegExpExecArray | null, last = 0
        while ((match = pattern.exec(text))) {
          fragment.append(document.createTextNode(text.slice(last, match.index)))
          for (const id of match[1].split(/[,，、;；]/).map(item => item.trim())) {
            const source: any = sourceMap.get(id); if (!source) continue
            const button = document.createElement('button')
            button.className = 'inline-citation'; button.textContent = source.line ? `第 ${source.line} 行` : `第 ${source.page} 页`; button.dataset.tip = source.text
            button.onclick = () => jump(source); fragment.append(button)
          }
          last = pattern.lastIndex
        }
        if (last) { fragment.append(document.createTextNode(text.slice(last))); node.parentNode?.replaceChild(fragment, node) }
      }
    }
    if (message.finishedAt) void renderDiagrams(element, dark.value, uiStyle.value)
    // 回答里的 ```ui 块画成可操作的界面；表单的按钮把填好的内容当作下一个问题发出去。
    mountIntelligentUi(element, { streaming: !message.finishedAt, onAction: text => { if (!busy.value) void send(text) } })
  }
  // Streaming answers re-render at most every 90ms; markdown and KaTeX stay cheap.
  function scheduleRender(element: HTMLElement, message: Message) {
    // 流式输出时对话区每 90ms 重排一次：图片底板上的玻璃先撤掉折射透镜，停下再装回。
    if (!message.finishedAt) nudgeGlassMotion()
    if (message.finishedAt || !renderTimers.has(element)) {
      clearTimeout(renderTimers.get(element)); renderTimers.delete(element)
      renderAnswer(element, message)
      // 每次重画都要把整篇回答再解析一遍：超过四千字的长回答隔得久一点，滚动和输入不被拖住。
      if (!message.finishedAt) renderTimers.set(element, setTimeout(() => { renderTimers.delete(element); renderAnswer(element, message) }, message.content.length > 4000 ? 180 : 90))
      return
    }
  }
  const vAnswer = {
    mounted: (el: HTMLElement, binding: any) => renderAnswer(el, binding.value),
    updated: (el: HTMLElement, binding: any) => { if (renderedKeys.get(el) !== answerKey(binding.value)) scheduleRender(el, binding.value) },
    beforeUnmount: (el: HTMLElement) => { clearTimeout(renderTimers.get(el)); renderTimers.delete(el) },
  }
  const codeTimers = new Set<ReturnType<typeof setTimeout>>()
  function answerClick(event: MouseEvent) {
    // 草稿牌子：点一下打开草稿，再点一下收起。
    if ((event.target as Element).closest('[data-draft]')) { toggleDraft(state.value.id); return }
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-copy]')
    if (!button) return
    const code = button.closest('.answer-code-block')?.querySelector('code')?.textContent || ''
    void copy(code).then(ok => {
      if (!ok) return
      button.classList.add('copied'); button.setAttribute('aria-label', '已复制'); button.dataset.tip = '已复制'
      const timer = setTimeout(() => {
        codeTimers.delete(timer)
        button.classList.remove('copied'); button.setAttribute('aria-label', '复制代码'); button.dataset.tip = '复制代码'
      }, 1400)
      codeTimers.add(timer)
    })
  }
  // 复制问题、复制回答：图标换成对勾一会儿，知道已经复制了。
  const copiedId = ref('')
  let copiedTimer = 0
  function copyMessage(message: Message) {
    // 学习对话里给应用看的块（题目的 JSON 连同答案、路线图、结论）不复制出去，题目只留题干和选项。
    void copy(message.role === 'assistant' ? readableLearning(normalizeLearning(message.content)) : message.content).then(ok => {
      if (!ok) return
      copiedId.value = message.id; clearTimeout(copiedTimer)
      copiedTimer = window.setTimeout(() => { copiedId.value = '' }, 1400)
    })
  }
  onBeforeUnmount(() => {
    clearTimeout(copiedTimer)
    for (const timer of codeTimers) clearTimeout(timer)
    codeTimers.clear()
  })
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); return true } catch { state.value.status = '复制失败，请手动选择文字。'; state.value.error = true; return false }
  }
  return { vAnswer, answerClick, copiedId, copyMessage }
}
