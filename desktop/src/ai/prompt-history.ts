// 输入框的历史消息：像 Claude Code 一样，在阅读助手的输入框里按 ↑ / ↓ 翻以前发过的问题。
// 所有对话、所有文档共用一份，记最近 100 条，连着重复的只留一条。
// 这里只有不碰界面的逻辑：记一条、往前翻、往后翻、草稿留着；存取（本机设置）由调用方传进来。
export const HISTORY_LIMIT = 100
export const HISTORY_KEY = 'ai.prompt.history.v1'

/** 记下一条发出去的问题：首尾空白去掉，空的不记；和最近一条一样就不再记；只留最近 limit 条。没有变化时原样返回同一个列表。 */
export function remember(list: readonly string[], text: string, limit = HISTORY_LIMIT): readonly string[] {
  const value = text.trim()
  if (!value || list.at(-1) === value) return list
  return [...list, value].slice(-limit)
}
/** 存着的文字读回列表：不是字符串、空的丢掉，连着重复的并成一条，只留最近 limit 条。读不懂就当没有。 */
export function parseHistory(raw: string | null | undefined, limit = HISTORY_LIMIT): readonly string[] {
  let value: unknown
  try { value = JSON.parse(raw || '[]') } catch { return [] }
  if (!Array.isArray(value)) return []
  return value.reduce<readonly string[]>((list, item) => typeof item === 'string' ? remember(list, item, limit) : list, [])
}

/** 正在翻：items 是开始翻那一刻的历史（翻的途中别处又发了问题，也不错位），at 是翻到第几条，draft 是开始翻之前输入框里的字。没在翻时是 null。 */
export type Browse = { items: readonly string[]; at: number; draft: string } | null
/** 按下 ↑ / ↓ 时光标在不在输入框的第一行、最后一行（按屏幕上折出来的行算；输入框空着时两样都算）。 */
export type Caret = { first: boolean; last: boolean }
/** 换上去的文字和之后的翻动状态；caret 是光标放哪：往前翻放在第一行（再按 ↑ 接着往前，不用先一行行爬上去），往后翻放在末尾（再按 ↓ 接着往后）。
 *  'start' 时整条只有一行的话，放在行尾也还在第一行：调用方可以放在行尾，方便接着改。 */
export type Step = { text: string; browse: Browse; caret: 'start' | 'end' }

/**
 * 输入框里按了 ↑ 或 ↓：要换成哪一条。返回 null 时不拦这一下（光标照常上下移动）。
 * - ↑ 只在光标在第一行时翻：没在翻时从最近一条开始，并记下输入框里原来的字；已经是最早一条就不动。
 * - ↓ 只在光标在最后一行、而且正在翻时翻：换成更近的一条；已经是最近一条时回到开始翻之前的草稿。
 */
export function historyKey(key: 'up' | 'down', caret: Caret, list: readonly string[], browse: Browse, current: string): Step | null {
  if (key === 'up') {
    if (!caret.first) return null
    if (!browse) return list.length ? { text: list.at(-1)!, browse: { items: list, at: list.length - 1, draft: current }, caret: 'start' } : null
    if (browse.at <= 0) return null
    return { text: browse.items[browse.at - 1]!, browse: { ...browse, at: browse.at - 1 }, caret: 'start' }
  }
  if (!caret.last || !browse) return null
  if (browse.at >= browse.items.length - 1) return { text: browse.draft, browse: null, caret: 'end' }
  return { text: browse.items[browse.at + 1]!, browse: { ...browse, at: browse.at + 1 }, caret: 'end' }
}

export type HistoryStorage = { getSetting(key: string): Promise<string | null>; setSetting(key: string, value: string): Promise<void> }
/** 一份记在本机设置里的历史。还没读出来时发的也记着，读出来以后接在后面；读完之后每记一条就存一次。 */
export function createHistory(storage: HistoryStorage, key = HISTORY_KEY, limit = HISTORY_LIMIT) {
  let items: readonly string[] = [], early: string[] = [], loaded = false
  const save = () => storage.setSetting(key, JSON.stringify(items)).catch(() => { /* 存不进去就只在这次有效 */ })
  const ready = storage.getSetting(key).catch(() => null).then(raw => {
    items = early.reduce((list, text) => remember(list, text, limit), parseHistory(raw, limit))
    loaded = true
    if (early.length) { early = []; return save() }
  })
  return {
    get items() { return items },
    ready,
    add(text: string) {
      const next = remember(items, text, limit)
      if (next === items) return
      items = next
      if (loaded) void save(); else early.push(text)
    },
  }
}
let shared: ReturnType<typeof createHistory> | undefined
/** 所有助手窗口（主对话、附属对话、几个窗口）共用的那一份。 */
export function sharedHistory(storage: HistoryStorage) { return shared ||= createHistory(storage) }
