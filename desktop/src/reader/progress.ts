import { isCopy } from '../document/workspace.ts'
import type { Doc, Library } from '../sdk/types'
import type { MarkdownAnchor, MdView, ReaderPort } from './contract'

type ProgressOptions = {
  library: Pick<Library, 'getSetting' | 'setSetting' | 'update'>
  getDocument: (id: string) => Doc | undefined
  getReader: (id: string) => Pick<ReaderPort, 'getViewState'> | undefined
  updateLocal: (doc: Doc) => void
  reportError: (message: string, error: unknown) => void
}

export function createReaderProgress({ library, getDocument, getReader, updateLocal, reportError }: ProgressOptions) {
  let progressTimer: ReturnType<typeof setTimeout>
  const pendingProgress = new Map<string, Partial<Doc>>()
  const progressWrites = new Map<string, Promise<void>>()

  // Markdown 回到上次读到的地方：库里只存了比例，比例要按当时阅读区的高度折算——关掉时下面多一条「已框选…」、窗口高矮不同，
  // 再开就差出几十像素。所以另记下标记线那一行的第一个字（和书签、再开一份一样按字落位），和比例一起存；再开时比例对得上就按字落位。
  const MD_ANCHOR_KEY = 'markdown.anchor.v1'
  let markdownAnchors: Record<string, MarkdownAnchor> = {}
  const markdownAnchorsReady = library.getSetting(MD_ANCHOR_KEY).then(value => {
    try { const parsed = JSON.parse(value || '{}'); if (parsed && typeof parsed === 'object') markdownAnchors = parsed } catch { /* 没有记录 */ }
  }).catch(() => {})
  /** 记下这一份 Markdown 现在读到的那个字（阅读器还在时；查看源码时量不出来就忘掉，回到按比例）。返回记录有没有变。 */
  function keepMarkdownAnchor(id: string, progress: number | undefined) {
    const instance = getReader(id)
    if (!instance?.getViewState || progress === undefined || !['markdown', 'html'].includes(getDocument(id)?.kind || '')) return false
    const view = instance.getViewState() as MdView | undefined
    if (view?.line && view.offset !== undefined) markdownAnchors[id] = { line: view.line, part: view.part, offset: view.offset, dy: view.dy, progress }
    else if (markdownAnchors[id]) delete markdownAnchors[id]
    else return false
    return true
  }
  /** 打开时用的起点：比例和记下这个字时一样（期间没在别处改过位置），就带上这个字。 */
  function markdownStart(doc: Doc) {
    const anchor = doc.kind !== 'pdf' ? markdownAnchors[doc.id] : undefined
    return anchor && Math.abs(anchor.progress - (doc.progress || 0)) < 1e-6 ? { line: anchor.line, part: anchor.part, offset: anchor.offset, dy: anchor.dy, progress: anchor.progress } : undefined
  }
  async function flushProgress() {
    clearTimeout(progressTimer)
    const pending = [...pendingProgress]; pendingProgress.clear()
    // 趁阅读器还在（关标签时随后就拆掉）先记下读到的那个字。
    let anchored = false
    for (const [id, patch] of pending) if (keepMarkdownAnchor(id, patch.progress)) anchored = true
    if (anchored) void library.setSetting(MD_ANCHOR_KEY, JSON.stringify(markdownAnchors)).catch(() => {})
    await Promise.all(pending.map(([id, patch]) => writeReadingUpdate(id, patch, '阅读位置保存失败')))
  }
  function writeReadingUpdate(id: string, patch: Partial<Doc>, message: string) {
    if (isCopy(id)) return Promise.resolve()
    const write = (progressWrites.get(id) || Promise.resolve()).then(async () => {
      try { updateLocal(await library.update(id, patch)) }
      catch (error) { reportError(message, error) }
    })
    progressWrites.set(id, write)
    void write.finally(() => { if (progressWrites.get(id) === write) progressWrites.delete(id) })
    return write
  }
  function queueProgress(id: string, patch: Partial<Doc>) {
    if (isCopy(id)) return
    pendingProgress.set(id, patch)
    clearTimeout(progressTimer); progressTimer = setTimeout(flushProgress, 800)
  }
  function onWidthDrag(dragging: boolean) {
    // 上一次滚动的存盘回调会刷新整个标签页，留到松手再写。
    if (dragging) clearTimeout(progressTimer)
    else if (pendingProgress.size) { clearTimeout(progressTimer); progressTimer = setTimeout(flushProgress, 800) }
  }

  async function forgetDocument(id: string) {
    pendingProgress.delete(id)
    await markdownAnchorsReady
    delete markdownAnchors[id]
    const saved = JSON.parse(await library.getSetting(MD_ANCHOR_KEY) ?? '{}')
    if (Object.hasOwn(saved, id)) {
      delete saved[id]
      await library.setSetting(MD_ANCHOR_KEY, JSON.stringify(saved))
    }
  }
  return {
    forgetDocument,
    markdownAnchorsReady, markdownStart, flushProgress, writeReadingUpdate, queueProgress, onWidthDrag,
    getPendingProgress: (id: string) => pendingProgress.get(id),
    getProgressWrite: (id: string) => progressWrites.get(id),
  }
}
