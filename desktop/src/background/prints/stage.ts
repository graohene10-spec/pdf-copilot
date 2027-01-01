import type { LoopStart } from '../engines'
import './stage.css'

type Rect = [x: number, y: number, width: number, height: number]
type Print = {
  draw: (svg: string, rect?: Rect, parent?: HTMLElement) => HTMLElement
  pivot: (x: number, y: number, parent?: HTMLElement) => HTMLElement
  move: (layer: HTMLElement, frames: string[], cycles?: number, linear?: boolean) => void
}

// 画板为 1000 × 900。静态图和局部运动层共用画板坐标，缩放由容器控制。
// 只有本地绘图模块提供 SVG；运动只改变外层 HTML 元素的 transform。
export function print(id: string, seconds: number, compose: (print: Print) => void): LoopStart {
  return (host, { reduced }) => {
    const doc = host.ownerDocument
    const root = doc.createElement('div')
    root.className = id + '-root cx-print'
    const stage = doc.createElement('div')
    stage.className = 'cx-plate'
    root.append(stage)
    const animations: Animation[] = []

    function draw(svg: string, [x, y, width, height]: Rect = [0, 0, 1000, 900], parent: HTMLElement = stage) {
      const layer = doc.createElement('div')
      Object.assign(layer.style, {
        left: x / 10 + '%', top: y / 9 + '%', width: width / 10 + '%', height: height / 9 + '%',
      })
      if (svg) layer.innerHTML = `<svg viewBox="${x} ${y} ${width} ${height}" preserveAspectRatio="none" focusable="false">${svg}</svg>`
      parent.append(layer)
      return layer
    }
    function pivot(x: number, y: number, parent: HTMLElement = stage) {
      const group = draw('', undefined, parent)
      group.style.transformOrigin = `${x / 10}% ${y / 9}%`
      return group
    }
    function move(layer: HTMLElement, frames: string[], cycles = 1, linear = false) {
      if (reduced) { layer.style.transform = frames[0]; return }
      const easing = linear ? 'linear' : 'ease-in-out'
      const keys = frames.map(transform => ({ transform, easing }))
      animations.push(layer.animate(keys, { duration: seconds * 1000 / cycles, iterations: Infinity }))
    }
    compose({ draw, pivot, move })
    host.append(root)
    let held = false
    const sync = () => {
      for (const animation of animations) {
        if (held || doc.hidden) animation.pause()
        else animation.play()
      }
    }
    doc.addEventListener('visibilitychange', sync)
    if (doc.hidden) sync()
    return {
      pause() { held = true; sync() },
      resume() { held = false; sync() },
      destroy() {
        doc.removeEventListener('visibilitychange', sync)
        for (const animation of animations) animation.cancel()
        root.remove()
      },
    }
  }
}
