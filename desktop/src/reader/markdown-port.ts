import { watchCaptureElements } from './capture-watch.ts'
import type { LegacyMethods, ReaderPort } from './contract'

type MarkdownReader = Pick<LegacyMethods, 'goToPage' | 'getCaptureElements'> & { readonly body: HTMLElement | undefined }
type MarkdownPort = Required<Pick<ReaderPort, 'jump' | 'watchCapture' | 'freezePaper'>> & { dispose(): void }

/** 引用折成两行时按指着的那一行摆。 */
export function markdownLinkRect(rects: readonly DOMRect[], x: number, y: number): DOMRect | undefined {
  return rects.find(rect => y >= rect.top - 1 && y <= rect.bottom + 1 && x >= rect.left - 1 && x <= rect.right + 1) || rects[0]
}

export function createMarkdownPort(reader: MarkdownReader): MarkdownPort {
  let paperWatch: ResizeObserver | undefined
  let width: number | undefined

  return {
    jump(to) {
      return reader.goToPage(to.line || to.page || 1)
    },
    watchCapture(selection, changed) {
      return watchCaptureElements(reader.getCaptureElements(selection), changed)
    },
    freezePaper(frozen) {
      const paper = reader.body
      if (!paper) return
      // 阅读和源码共用这一张纸。首次收放才开始观察，没量到宽度时不强制排版。
      if (!paperWatch) {
        paperWatch = new ResizeObserver(([entry]) => { width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width })
        paperWatch.observe(paper)
      }
      if (frozen) { if (!paper.style.width && width) { paper.style.width = `${width}px`; paper.dataset.frozen = '' } }
      else if ('frozen' in paper.dataset) { paper.style.removeProperty('width'); delete paper.dataset.frozen }
    },
    dispose() { paperWatch?.disconnect() },
  }
}
