/*
 * 教程的课程表和「看过了没有」。一课由几个小节依次放完（小节就是以前的一课，脚本在 lessons.ts）；
 * 这里只有编号、课名、说明和内容版本，加上存档的读写和从旧存档的一次性迁移。全是纯数据、纯函数，单元测试直接引用。
 */

/** parts：依次放的小节编号；rev：这一课的内容版本，以后补了内容就加一，看过旧版本的人重新显示没看过。 */
export type ChapterPlan = { id: string; title: string; note: string; parts: string[]; rev: number }

export const CHAPTER_PLAN: ChapterPlan[] = [
  { id: 'setup', title: '接入 AI', note: '连上服务，给每个功能选模型', parts: ['setup'], rev: 1 },
  { id: 'ask', title: '选中就问', note: '解释、图解、翻译、截图提问', parts: ['explain', 'visual', 'translate', 'capture'], rev: 1 },
  { id: 'assistant', title: '阅读助手', note: '提问、追问、指令，管理对话和记忆', parts: ['assistant', 'manage'], rev: 1 },
  { id: 'study', title: '学习', note: '摸底、出大纲、带读，看学习进度', parts: ['learn', 'outline'], rev: 1 },
  { id: 'links', title: '书内链接与书签', note: '预览、跳转、跳回去，夹书签', parts: ['links', 'bookmark'], rev: 1 },
  { id: 'tools', title: '阅读工具', note: '标记、目录、搜索、并排、放映、计时', parts: ['ink', 'view', 'tabs', 'present', 'focus'], rev: 1 },
  { id: 'shelf', title: '文档库与总结', note: '导入、搜索、分组、改名，写总结', parts: ['library', 'summary'], rev: 1 },
  { id: 'look', title: '外观', note: '界面风格、深浅色，自己的图片做底板', parts: ['look'], rev: 1 },
]

/** 这一版里内容有变化的课：从旧存档迁过来时，哪怕原来那几个小节都看过，也算没看过。 */
export const FRESH = ['links', 'tools', 'look']

/** seen：每一课看过的是哪个内容版本；hidden：启动时不再自动弹出。 */
export type TourProgress = { seen: Record<string, number>; hidden: boolean }
export const KEY = 'tour.v2'
/** 旧存档：{ done: 看完的课的编号, hidden }。只读不写，退回旧版本时进度还在。 */
export const OLD_KEY = 'tour.v1'

type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void }
const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
function parse(raw: string | null): unknown { try { return raw ? JSON.parse(raw) : null } catch { return null } }

/** 读新存档；不是一个对象（没有、坏了）就是 null。seen 里只留正整数版本。 */
export function readProgress(raw: string | null): TourProgress | null {
  const saved = parse(raw)
  if (!plain(saved)) return null
  const seen: Record<string, number> = {}
  if (plain(saved.seen)) for (const [id, rev] of Object.entries(saved.seen)) if (Number.isInteger(rev) && (rev as number) > 0) seen[id] = rev as number
  return { seen, hidden: saved.hidden === true }
}

/** 从旧存档迁一次：一课的小节都在旧的 done 里、又不是有新内容的课，就算看过第 1 版；hidden 照搬。 */
export function migrate(oldRaw: string | null, chapters: Pick<ChapterPlan, 'id' | 'parts'>[] = CHAPTER_PLAN, fresh: string[] = FRESH): TourProgress {
  const saved = parse(oldRaw)
  if (!plain(saved)) return { seen: {}, hidden: false }
  const done = new Set(Array.isArray(saved.done) ? saved.done.filter((id): id is string => typeof id === 'string') : [])
  const seen: Record<string, number> = {}
  for (const chapter of chapters) if (!fresh.includes(chapter.id) && chapter.parts.length && chapter.parts.every(id => done.has(id))) seen[chapter.id] = 1
  return { seen, hidden: saved.hidden === true }
}

/** 看过 = 看过的版本不低于这一课现在的版本。 */
export const isSeen = (progress: TourProgress, chapter: Pick<ChapterPlan, 'id' | 'rev'>) => (progress.seen[chapter.id] ?? 0) >= chapter.rev

/** 读进度：有新存档就用它；没有（或坏了）就从旧存档迁一次，立刻写成新存档。旧存档不动。 */
export function loadProgress(store: Store, chapters: Pick<ChapterPlan, 'id' | 'parts'>[] = CHAPTER_PLAN, fresh: string[] = FRESH): TourProgress {
  const current = readProgress(store.getItem(KEY))
  if (current) return current
  const moved = migrate(store.getItem(OLD_KEY), chapters, fresh)
  saveProgress(store, moved)
  return moved
}

export function saveProgress(store: Store, progress: TourProgress) {
  try { store.setItem(KEY, JSON.stringify({ seen: progress.seen, hidden: progress.hidden })) } catch { /* 存不下就算了 */ }
}
