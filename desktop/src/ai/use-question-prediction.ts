import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { AppPreferences } from '../settings/model'
import { offerSpaced } from '../ui/hints.ts'
import { isNative } from './native-models.ts'
import { predictQuestion, predictionKey } from './predict.ts'
import { predictSettings, type loadAiSettings } from './settings.mjs'
import type { ChatState, Message } from './workspace'

type PredictionInputs = {
  props: { document: { id: string; title: string; kind: string }; context?: { page?: number }; side?: boolean }
  state: Ref<ChatState>
  messages: Ref<Message[]>
  selected: Ref<{ text?: string }>
  includeDocument: Ref<boolean>
  preferences: Ref<AppPreferences>
  settings: Ref<ReturnType<typeof loadAiSettings>>
  busy: Ref<boolean>
  prompt: Ref<string>
}

export function predictionHistory(messages: Message[]) {
  return messages.filter(item => item.content && !item.failed).map(item => ({ role: item.role, content: item.content }))
}

export function useQuestionPrediction({ props, state, messages, selected, includeDocument, preferences, settings, busy, prompt }: PredictionInputs) {
  const prediction = ref('')
  let predicting: AbortController | undefined
  let predictionOwner = ''
  let predictTimer: ReturnType<typeof setTimeout> | undefined
  let dismissed = ''
  watch(() => preferences.value.assistant.predictQuestions, enabled => {
    if (enabled) return
    clearTimeout(predictTimer); predicting?.abort(); predicting = undefined
    prediction.value = ''; dismissed = ''
  }, { flush: 'sync' })
  function predictContext() {
    return { document: { ...props.document }, page: props.context?.page || 1, includePage: includeDocument.value, level: preferences.value.assistant.predictLevel, selection: selected.value.text || '', history: predictionHistory(messages.value) }
  }
  // 只有真正的上下文——已经有对话，或选中了文字——才预判；空白的新对话不猜。输入、发送、换页都会取消在途请求。
  // 总结对话里不猜下一问：输入框是用来写怎么改的，冒出一个不相干的问题只会添乱。
  const predictable = computed(() => !props.side && !state.value.summary && !state.value.learning && preferences.value.assistant.predictQuestions && !busy.value && !prompt.value && (Boolean(selected.value.text) || messages.value.some(item => item.content && !item.failed)))
  // 「Tab 采用」交给隔几次才冒一回的提醒气泡；输入框里只留淡色的问题本身。采用过一次就不再提。
  watch(prediction, (value, previous) => { if (value && !previous) offerSpaced('predict-accept', ['Tab'], '采用预测的问题') })
  watch(() => [predictable.value, state.value.id, props.document.id, props.context?.page, selected.value.text, messages.value.length, messages.value.at(-1)?.finishedAt] as const, () => {
    clearTimeout(predictTimer); predicting?.abort(); predicting = undefined
    const context = predictContext(), key = predictionKey(context)
    // 猜测只属于它算出来的那场对话、那份文档：换了对话或文档立刻清掉，不把别处的问题带过来。
    const owner = `${state.value.id}|${props.document.id}`
    if (owner !== predictionOwner) { prediction.value = ''; predictionOwner = owner }
    // 没有上下文（空白的新对话、没选中文字）、正在输入或回答中：不显示猜测。
    if (!predictable.value) { prediction.value = ''; return }
    if (key === dismissed) { prediction.value = ''; return }
    // 同一场对话里换页、来新消息时先留着上一条猜测，等新的算出来再替换；新的没算出来就撤掉旧的。
    predictTimer = setTimeout(() => {
      const request = new AbortController(); predicting = request
      predictQuestion(context, request.signal).then(question => { if (predicting === request && !request.signal.aborted && preferences.value.assistant.predictQuestions && !prompt.value && !busy.value) prediction.value = question || '' }).catch(() => { if (predicting === request && !request.signal.aborted) prediction.value = '' }).finally(() => { if (predicting === request) predicting = undefined })
    }, isNative(predictSettings(settings.value).provider) ? 2600 : 1200) // Codex 每次预判都是一整轮对话：多等一会儿，翻页时不白跑
  }, { immediate: true })
  function dismissPrediction() { dismissed = predictionKey(predictContext()); prediction.value = '' }
  onBeforeUnmount(() => { clearTimeout(predictTimer); predicting?.abort() })
  return { prediction, dismissPrediction }
}
