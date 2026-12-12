// 书内链接预览小窗「跟着书页走」的那一半（PeekFrame 用）。钉住的小窗被阅读器用 Teleport 送进书页的滚动层以后，
// 滚动、被工具栏和别的栏目遮住都由浏览器带着走；这里只管把它摆在锚（PDF：链接所在的那一页；Markdown：链接所在的那一块）旁边：
// 锚挪了、变大变小了就重摆，拖动后记下它相对锚的新位置。做法和快速解释的卡片（ExplainCard）一样，换算在 follow-geometry 里。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { pointAt, relOf, scaleOf, toLayer, toScreen, type Layer, type Point, type Rel, type Unit } from './follow-geometry'

/** 一张钉住的小窗记在阅读器那边的东西（切走再回来、放映进出都靠它原样摆回去）。
 *  follow：跟着书页走，还是停在屏幕上。rel：相对锚左上角的位置（PDF 是那一页宽高的比例，Markdown 是离那一块几个字远）；
 *  还没有（刚钉住、刚从屏幕上切回来）就在进滚动层时按它眼下在屏幕上的位置记。
 *  base：记下 rel 那一刻一个单位有多大（PDF：页宽；Markdown：正文字号，含整篇缩放）；之后变成几倍，小窗连同里面的内容就放大几倍。 */
export type PeekDock = { follow: 'page' | 'screen'; rel?: Rel; base?: number }

/** PeekFrame 发出，PagePeek 和 MarkdownPeek 原样转给阅读器。 */
export type PeekEvents = {
  go: []
  pin: []
  close: []
  enter: []
  leave: []
  move: [left: number, top: number]
  scroll: [top: number]
}

/** 滚动层里书页（或正文）本身撑出来的范围（滚动层里的坐标）：不算浮在上面的预览小窗、快速解释卡片。
 *  拖它们时右边、下边不超过这里，不把阅读区撑出多余的左右 / 上下滚动。zoom：滚动层正被动画放大的倍数。 */
export function contentExtent(layer: HTMLElement, zoom = 1): { width: number; height: number } {
  const box = layer.getBoundingClientRect(), style = getComputedStyle(layer)
  let width = 0, height = 0
  for (const child of layer.children) {
    if (child.matches('.page-peek, .explain-card')) continue
    const r = child.getBoundingClientRect()
    if (!r.width && !r.height) continue
    width = Math.max(width, (r.right - box.left) / zoom - layer.clientLeft + layer.scrollLeft)
    height = Math.max(height, (r.bottom - box.top) / zoom - layer.clientTop + layer.scrollTop)
  }
  // 书页比滚动层窄（两边留白）时，留白处本来就在滚动范围里：照样能放。
  return { width: Math.max(layer.clientWidth, width + parseFloat(style.paddingRight || '0')), height: Math.max(layer.clientHeight, height + parseFloat(style.paddingBottom || '0')) }
}

/** 浮层在滚动层里占的宽高（滚动层里的坐标）：连同伸出边框外的拖拽把手一起算。 */
export function footprint(el: HTMLElement, zoom = 1): { width: number; height: number } {
  const box = el.getBoundingClientRect()
  let right = box.right, bottom = box.bottom
  for (const child of el.children) {
    const r = child.getBoundingClientRect()
    if (r.width || r.height) { right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom) }
  }
  return { width: (right - box.left) / zoom, height: (bottom - box.top) / zoom }
}

/** layer：小窗现在所在的滚动层（没在里面就没有）；anchor：它的锚；em：Markdown 正文一个字现在的大小（PDF 不给，按页的宽高算）；
 *  left / top：它在屏幕上的位置（没在滚动层里时用的）；width：没放大时的宽。 */
type Source = { readonly dock?: PeekDock; readonly layer?: HTMLElement | null; readonly anchor?: HTMLElement | null; readonly em?: number; readonly left: number; readonly top: number; readonly width: number }

export function usePeekFollow(props: Source) {
  /** 在滚动层里的位置（position: absolute 的 left / top）和放大的倍数。 */
  const at = ref<Point>({ left: 0, top: 0 }), scale = ref(1)
  const docked = computed(() => Boolean(props.layer && props.dock))
  let dragging = false
  // 滚动层排版时的宽（ResizeObserver 报的，不含 transform）。栏目开合时滚动层带着一段弹性缩放的动画，
  // 这期间量到的屏幕坐标都乘了动画的倍数：拿量到的宽比一下排版的宽就知道是几倍，除回去。
  let layerWidth = 0

  /** 量一遍，都换成滚动层里的坐标：滚动层、锚的左上角、一个单位的大小。锚不在页面上（正文正在重画）就量不出来。 */
  function frame(): { layer: Layer; anchor: Point; unit: Unit } | undefined {
    const element = props.layer, anchor = props.anchor
    if (!element || !anchor?.isConnected) return
    const box = element.getBoundingClientRect(), slot = anchor.getBoundingClientRect()
    if (!slot.width || !box.width) return
    const ratio = layerWidth ? box.width / layerWidth : 1, zoom = Math.abs(ratio - 1) < .0001 ? 1 : ratio
    const layer = { left: box.left, top: box.top, clientLeft: element.clientLeft, clientTop: element.clientTop, scrollLeft: element.scrollLeft, scrollTop: element.scrollTop, zoom }
    return { layer, anchor: toLayer(slot, layer), unit: props.em ? { x: props.em, y: props.em } : { x: slot.width / zoom, y: slot.height / zoom } }
  }
  function locate() {
    const now = frame(), rel = props.dock?.rel
    if (!now || !rel) return
    scale.value = scaleOf(now.unit.x, props.dock!.base)
    at.value = pointAt(rel, now.anchor, now.unit)
  }
  /** 滚动层的左边、上边以外滚不到：小窗不放到那儿去，总留一截标题栏在滚得到的地方。
   *  拖动时右边、下边也不出书页撑出来的范围（limit，按下时量），不把阅读区撑出多余的滚动。 */
  let limit: Point | undefined
  const reachable = (point: Point): Point => ({
    left: Math.max(60 - props.width * scale.value, limit ? Math.min(limit.left, point.left) : point.left),
    top: Math.max(0, limit ? Math.min(limit.top, point.top) : point.top),
  })
  function remember(screen: Point) {
    const now = frame(), dock = props.dock
    if (!now || !dock) return
    dock.base = now.unit.x
    scale.value = 1
    dock.rel = relOf(reachable(toLayer(screen, now.layer)), now.anchor, now.unit)
  }

  let observer: ResizeObserver | undefined
  watch(() => props.layer, layer => {
    observer?.disconnect(); observer = undefined; layerWidth = 0
    if (!layer || !props.dock) return
    // 刚钉住、刚从屏幕上切回来的还没记过位置：按它眼下在屏幕上的地方记。切走再回来、放映完回来的带着记好的位置，只重摆。
    if (!props.dock.rel) remember({ left: props.left, top: props.top })
    locate()
    // 锚和它到滚动层之间的每一层：谁的大小变了（缩放、重排、窗口和栏目的宽窄），锚都可能挪地方。
    observer = new ResizeObserver(entries => {
      for (const entry of entries) if (entry.target === layer) layerWidth = entry.borderBoxSize[0]!.inlineSize
      if (!dragging) locate()
    })
    for (let node = props.anchor; node && node !== layer; node = node.parentElement) observer.observe(node)
    observer.observe(layer)
  }, { flush: 'sync', immediate: true })
  // Markdown 改了字号、缩放了整篇：那一块的大小不一定变，也按新的字号重摆。
  watch(() => props.em, locate, { flush: 'post' })
  onBeforeUnmount(() => observer?.disconnect())

  /** 切换。切到屏幕上：返回它眼下在屏幕上的位置，停在那儿。切回书页：记的位置作废，进了滚动层按当时的位置重新记。 */
  function toggle(): Point | undefined {
    const dock = props.dock
    if (!dock) return
    if (dock.follow === 'screen') { dock.rel = undefined; dock.follow = 'page'; return }
    const now = frame()
    dock.follow = 'screen'
    return now && toScreen(at.value, now.layer)
  }
  /** 拖动。grab：按下时指针离小窗左上角多远；dragTo：小窗左上角到屏幕上的这个点（中途书页滚了，它也还在指针下）；drop：松手，记成相对锚的位置。
   *  可以拖到页外的空白处（页边），只是不出滚动层的左边、上边。 */
  function grab(pointer: Point, el?: HTMLElement) {
    const now = frame(), here = now ? toScreen(at.value, now.layer) : pointer
    dragging = true
    if (now && props.layer && el) {
      const extent = contentExtent(props.layer, now.layer.zoom), size = footprint(el, now.layer.zoom)
      limit = { left: extent.width - size.width, top: extent.height - size.height }
    }
    return { x: pointer.left - here.left, y: pointer.top - here.top }
  }
  function dragTo(screen: Point) {
    const now = frame()
    if (now) at.value = reachable(toLayer(screen, now.layer))
  }
  function drop() {
    dragging = false; limit = undefined
    const now = frame(), dock = props.dock
    if (now && dock) dock.rel = relOf(at.value, now.anchor, now.unit)
  }

  const style = computed(() => docked.value
    ? { left: `${at.value.left}px`, top: `${at.value.top}px`, ...(Math.abs(scale.value - 1) > .002 ? { transform: `scale(${scale.value.toFixed(4)})` } : {}) }
    : { left: `${props.left}px`, top: `${props.top}px` })
  /** 小窗眼下被放大到几倍（没在滚动层里就是 1）：里面按像素画的内容（PDF 的书页）按它重画才清楚。 */
  const shown = computed(() => docked.value ? scale.value : 1)
  return { docked, style, scale: shown, toggle, grab, dragTo, drop }
}
