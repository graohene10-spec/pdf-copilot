import { computed, inject } from 'vue'
import { watchCaptureElements } from './capture-watch.ts'
import type { LegacyMethods, ReaderPort } from './contract'
import { LINKS, type Peek, type Spot } from './pdf-navigation.ts'
import { peekHostKey } from './peek-host.ts'
import { createPeekSession, peekBounds } from './peek-session.ts'
import type { RefDefinition } from './ref-links'

export function createPdfPort(reader: Pick<LegacyMethods, 'goToPage' | 'getCaptureElements'>): Pick<ReaderPort, 'jump' | 'watchCapture'> {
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

type PdfPeekHost = {
  readonly active: boolean
  readonly presenting: boolean
  spotOf(dest: unknown): Promise<Spot | null>
  spotFraction(spot: Spot): Promise<number>
  land(spot: Spot): void
}

export function usePdfPeek(reader: PdfPeekHost) {
  const dismissGraphPeek = inject<() => boolean | undefined>('dismissGraphPeek', () => false)
  const session = createPeekSession<Pick<Peek, 'page' | 'fraction' | 'label' | 'spot'>>(reader.land)
  // 小窗挂在工作区的 .peek-layer，压在书页、面板上面，工作区里的下拉、弹出层下面。
  const layer = inject(peekHostKey, null)
  const peekLayer = layer ? computed(() => layer.value || 'body') : document.querySelector<HTMLElement>('.app-main > .peek-layer') || 'body'

  function linkOver(event: PointerEvent) {
    // 放映时不弹预览。
    if (reader.presenting) return
    const link = (event.target as HTMLElement).closest?.<HTMLElement>(LINKS)
    if (!link) return
    session.linkOver(link, () => void openPeek(link))
  }
  function linkOut(event: PointerEvent) {
    const link = (event.target as HTMLElement).closest?.(LINKS)
    session.linkOut(link, event.relatedTarget)
  }
  async function openPeek(link: HTMLElement) {
    const target = (link as any).refTarget as RefDefinition | undefined
    const spot: Spot | null = target || await reader.spotOf((link as any).pdfDest).catch(() => null)
    if (!spot || !session.isHovering(link) || !reader.active || reader.presenting || !link.isConnected) return
    const fraction = spot.y === undefined ? undefined : await reader.spotFraction(spot)
    if (!session.isHovering(link) || !reader.active || reader.presenting || !link.isConnected) return
    const bounds = peekBounds(link.getBoundingClientRect(), window)
    session.showPeek(bounds, { page: spot.page, fraction, label: spot.label, spot, anchor: link.closest<HTMLElement>('.page-slot') || undefined, dock: { follow: 'page' } })
  }
  function referenceClick(event: MouseEvent) {
    const link = (event.target as HTMLElement).closest?.<HTMLElement>('.ref-link') as (HTMLElement & { refTarget?: RefDefinition }) | null
    if (!link?.refTarget) return
    event.preventDefault()
    session.cancelHover()
    void reader.land(link.refTarget)
  }

  const { peeks, peekScroll, dismissPeek, peekGo, peekPin, peekClose, peekEnter, peekLeave, scrolledAway, suspendHover, forgetHover, dispose } = session
  return {
    peekLayer, linkOver, linkOut, referenceClick, scrolledAway, suspendHover, forgetHover, dispose,
    peeks, peekScroll, dismissPeek: () => dismissGraphPeek() || dismissPeek(), peekGo, peekPin, peekClose, peekEnter, peekLeave,
  }
}
