export function isToolbarDragTarget(target: Element) {
  return !!target.closest('.reader-tools') && !target.closest('button,input,select,textarea,a,label,[role=slider],[contenteditable]')
}

export function readerBodyPaneId(target: Element) {
  return target.closest('.page-slot, .markdown-paper') ? target.closest<HTMLElement>('.reader-pane[data-pane-id]')?.dataset.paneId : undefined
}

export function isCaptureButton(target: Element) {
  return !!target.closest('.crop-toggle')
}

export function isReaderScroller(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement && target.matches('.pdf-scroll, .markdown-scroll')
}

export function isBookmarkBlankTarget(target: Element) {
  return !target.closest('.page-slot, .markdown-paper, button, input, textarea, a, .explain-card, .page-peek, .reading-pill, .document-outline')
}
