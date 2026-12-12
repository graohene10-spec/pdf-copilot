// 行内释义由独立的 createApp 挂载，和解释卡片共用 window 向主应用发消息。
const OPEN_AI_SETTINGS = 'kaizhi:open-ai-settings'
const EXPLAIN_MENU = 'kaizhi:explain-menu'

type ExplainMenuDetail = { kind: 'card' | 'note'; id: string; x: number; y: number }
export type ExplainMenuEvent = CustomEvent<ExplainMenuDetail>

export function requestAiSettings() {
  window.dispatchEvent(new CustomEvent(OPEN_AI_SETTINGS))
}

export function requestExplainMenu(detail: ExplainMenuDetail) {
  window.dispatchEvent(new CustomEvent(EXPLAIN_MENU, { detail }))
}

export function listenExplainEvents(openAiSettings: () => void, explainMenu: (event: ExplainMenuEvent) => void) {
  window.addEventListener(OPEN_AI_SETTINGS, openAiSettings)
  window.addEventListener(EXPLAIN_MENU, explainMenu as EventListener)
  return () => {
    window.removeEventListener(OPEN_AI_SETTINGS, openAiSettings)
    window.removeEventListener(EXPLAIN_MENU, explainMenu as EventListener)
  }
}
