import { watchCaptureElements } from './capture-watch.ts'
import type { Legacy, ReaderPort } from './contract'

export function createPdfPort(reader: Pick<Legacy, 'goToPage' | 'getCaptureElements'>): Required<Pick<ReaderPort, 'jump' | 'watchCapture'>> {
  return {
    jump(to) {
      if (to.page) return reader.goToPage(to.page, to.rect, true)
    },
    watchCapture(selection, changed) {
      const elements = reader.getCaptureElements(selection)
      const slot = elements.find(element => element.matches('.page-slot'))
      return watchCaptureElements(elements, changed, slot)
    },
  }
}
