// 钉在书页上的卡片（快速解释、书内链接的预览小窗）的位置换算：屏幕上的坐标、书页滚动层里的坐标、
// 相对锚（那一页 / 那一块）左上角的位置，三者互转。只做算术，不碰 DOM：量出来的数由用的人传进来。

/** 一个点：屏幕（视口）坐标，或滚动层里的坐标（卡片 position: absolute 时的 left / top）。 */
export type Point = { left: number; top: number }
/** 相对锚左上角的位置，以 Unit 为单位。 */
export type Rel = { x: number; y: number }
/** 一个单位有多大（像素）。PDF：那一页现在的宽和高，rel 就是比例；Markdown：正文一个字的大小（横竖相同），rel 是离那一块几个字远。 */
export type Unit = { x: number; y: number }
/** 滚动层：外框左上角在屏幕上的位置、边框宽、滚到的位置。
 *  zoom：滚动层自己正被放大的倍数（面板开合的弹性动画里它带着 transform，量到的屏幕坐标都乘了这个数）；平时是 1，可以不给。 */
export type Layer = { left: number; top: number; clientLeft: number; clientTop: number; scrollLeft: number; scrollTop: number; zoom?: number }

/** 屏幕上的点 → 滚动层里的坐标。 */
export function toLayer(screen: Point, layer: Layer): Point {
  const zoom = layer.zoom || 1
  return { left: (screen.left - layer.left) / zoom - layer.clientLeft + layer.scrollLeft, top: (screen.top - layer.top) / zoom - layer.clientTop + layer.scrollTop }
}
/** 滚动层里的坐标 → 屏幕上的点（眼下看到它的地方）。 */
export function toScreen(inLayer: Point, layer: Layer): Point {
  const zoom = layer.zoom || 1
  return { left: layer.left + (inLayer.left + layer.clientLeft - layer.scrollLeft) * zoom, top: layer.top + (inLayer.top + layer.clientTop - layer.scrollTop) * zoom }
}
/** 一个点相对锚左上角的位置。点、锚、单位要在同一套坐标里量（都在屏幕上，或都在滚动层里）。 */
export function relOf(point: Point, anchor: Point, unit: Unit): Rel {
  return { x: (point.left - anchor.left) / unit.x, y: (point.top - anchor.top) / unit.y }
}
/** 相对锚的位置 → 点（和锚同一套坐标）。 */
export function pointAt(rel: Rel, anchor: Point, unit: Unit): Point {
  return { left: anchor.left + rel.x * unit.x, top: anchor.top + rel.y * unit.y }
}
/** 卡片该放大几倍：一个单位现在的大小比记下位置那一刻（base）。没记过 base 就是原样。 */
export function scaleOf(now: number, base: number | undefined): number {
  return base && base > 0 && now > 0 ? now / base : 1
}
