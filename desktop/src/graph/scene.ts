import type { LayoutResult, Vec3 } from './layout.ts'
import type { NodeKind } from './types.ts'

export type SceneTheme = { ink: string; muted: string; accent: string; paper: string; style: string; dark: boolean }
export type Projected = { x: number; y: number; depth: number; visible: boolean; size: number }
export const denseChapter = 40
export type SceneEvents = {
  hover(id: string | null, at?: Projected): void
  activate(id: string): void
  frame(project: (id: string) => Projected | null): void
  settled(pointer?: { x: number; y: number }): void
}
type SceneNode = { id: string; kind: NodeKind; weight?: number; main?: boolean }
type Highlight = 'none' | 'one-hop' | 'ancestors'
export interface GraphScene {
  setData(nodes: SceneNode[], layout: LayoutResult): void
  focusSlab(slab: number): void
  front(): void
  highlight(nodes: ReadonlySet<string>, edges: Highlight): void
  setOptions(o: { redundant: boolean }): void
  setTheme(t: SceneTheme): void
  resize(width: number, height: number, dpr: number): void
  dispose(): void
}

type Edge = LayoutResult['edges'][number]
type Mark = { id: string; node: SceneNode; p: Vec3; radius: number }
type Chapter = LayoutResult['slabs'][number] & { nodes: Mark[]; ghosts: Mark[]; edges: Edge[]; outgoing: Edge[] }
type View = { chapter: Chapter; yaw: number; pitch: number; zoom: number; x: number; y: number }
const HOT = 1, DASHED = 2, SHADOW = 4, ARC = 8
const rad = Math.PI / 180
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const home = (chapter: Chapter): View => ({ chapter, yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0 })

function chapters(nodes: SceneNode[], layout: LayoutResult) {
  const book = new Map<number, Chapter>()
  for (const slab of layout.slabs) book.set(slab.slab, { ...slab, nodes: [], ghosts: [], edges: [], outgoing: [] })
  const incident = new Map<string, Edge[]>()
  for (const { id } of nodes) incident.set(id, [])
  for (const edge of layout.edges) {
    book.get(layout.nodes[edge.to].slab)!.edges.push(edge)
    if (edge.cross) book.get(layout.nodes[edge.from].slab)!.outgoing.push(edge)
    incident.get(edge.from)!.push(edge)
    incident.get(edge.to)!.push(edge)
  }
  const marks = new Map<string, Mark>()
  for (const node of nodes) {
    const { id, kind, main } = node
    const { p, slab } = layout.nodes[id]
    const base = kind === 'theorem' ? 6 : kind === 'lemma' ? 3 : 4
    const uses = node.weight ?? incident.get(id)!.filter(edge => edge.from === id).length
    const radius = base + Math.min(2, Math.log2(1 + uses) / 2) + (main ? 2 : 0)
    const mark = { id, node, p, radius }
    marks.set(id, mark)
    book.get(slab)!.nodes.push(mark)
  }
  for (const { id, of, p, slab } of layout.ghosts) {
    book.get(slab)!.ghosts.push({ ...marks.get(of)!, id, p })
  }
  return { book, incident }
}

function fit({ box: [left, bottom, right, top] }: Chapter, width: number, height: number) {
  if (left === right && bottom === top) return 1
  return Math.min(width * .84 / (right - left), height * .84 / (top - bottom))
}

// 先绕聚焦章中心转动。焦距和相机距离同比变化，中心平面每单位的像素数只由 fit 决定。
function camera(from: View, to: View, t: number, width: number, height: number) {
  const yaw = mix(from.yaw, to.yaw, t), pitch = mix(from.pitch, to.pitch, t)
  const angle = Math.min(1, Math.hypot(yaw, pitch) / (15 * rad))
  const turn = angle * angle * (3 - 2 * angle)
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
  const center = ({ box }: Chapter) => (box[1] + box[3]) / 2
  const y0 = mix(center(from.chapter), center(to.chapter), t)
  const z0 = mix(from.chapter.z, to.chapter.z, t)
  const scale = mix(fit(from.chapter, width, height), fit(to.chapter, width, height), t)
  const focal = height / (2 * Math.tan((1 + 14 * turn) * rad))
  const zoom = mix(from.zoom, to.zoom, t)
  const x0 = width / 2 + mix(from.x, to.x, t), screenY = height / 2 + mix(from.y, to.y, t)
  function project(p: Vec3, radius = 0): Projected {
    const x = p[0], y = p[1] - y0, z = p[2] - z0
    const rz = z * cy - x * sy
    const depth = (rz * cp + y * sp) * scale
    const k = focal / (focal - depth)
    const px = x0 + (x * cy + z * sy) * scale * k * zoom
    const py = screenY - (y * cp - rz * sp) * scale * k * zoom
    const size = radius * clamp(Math.sqrt(zoom) * k, .6, 1.6)
    const visible = k > 0 && px >= -size && px <= width + size && py >= -size && py <= height + size
    return { x: px, y: py, depth, size, visible }
  }
  return { project, turn, focal }
}

const polygons = { definition: 4, axiom: 6, corollary: 3, proposition: 4, property: 5 }
function shape(ctx: CanvasRenderingContext2D, kind: NodeKind, { x, y, size }: Projected) {
  ctx.beginPath()
  if (kind === 'theorem' || kind === 'lemma') {
    ctx.arc(x, y, size, 0, Math.PI * 2)
  } else {
    const sides = polygons[kind]
    for (let i = 0; i < sides; i++) {
      const a = (i * 2 / sides + (kind === 'definition' ? .25 : 0)) * Math.PI
      ctx.lineTo(x + Math.sin(a) * size, y - Math.cos(a) * size)
    }
    ctx.closePath()
  }
  ctx.fill()
}

export function createGraphScene(canvas: HTMLCanvasElement, events: SceneEvents): GraphScene {
  const ctx = canvas.getContext('2d')!
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const listeners = new AbortController()
  const { signal } = listeners
  let width = 0, height = 0, theme: SceneTheme, redundant = false
  let book = new Map<number, Chapter>(), incident = new Map<string, Edge[]>(), view: View
  let transition: { from: View; start: number } | null = null
  let vx = 0, vy = 0, last = 0, raf = 0
  let hovered: string | null = null, selected: ReadonlySet<string> = new Set(), mode: Highlight = 'none'
  const lit = new Set<string>(), bright = new Set<Edge>()
  const positions = new Map<string, Projected>()
  const targets: Mark[] = [], background: Mark[] = []

  function invalidate() {
    if (!raf && view && theme && width && height) raf = requestAnimationFrame(draw)
  }

  function highlight() {
    lit.clear()
    bright.clear()
    for (const id of selected) lit.add(id)
    if (mode === 'ancestors') {
      for (const id of lit) for (const e of incident.get(id) ?? []) {
        if (!e.dag || e.to !== id) continue
        bright.add(e)
        lit.add(e.from)
      }
    }
    const roots = new Set(mode === 'one-hop' ? selected : [])
    if (hovered) { roots.add(hovered); lit.add(hovered) }
    for (const id of roots) for (const e of incident.get(id) ?? []) {
      bright.add(e)
      lit.add(e.from)
      lit.add(e.to)
    }
    invalidate()
  }

  function hover(mark?: Mark) {
    const id = mark?.node.id ?? null
    if (hovered === id) return
    hovered = id
    highlight()
    events.hover(id, mark && positions.get(mark.id))
  }

  function paint(cam: ReturnType<typeof camera>, chapter: Chapter, alpha: number, active: boolean, dots: boolean) {
    const { project, turn } = cam
    const remember = (mark: Mark, at: Projected, hits: Mark[]) => {
      if (!active) return
      positions.set(mark.id, at)
      if (at.visible) hits.push(mark)
    }
    if (dots && turn) {
      const accents: Projected[] = []
      ctx.fillStyle = theme.muted
      for (const other of book.values()) {
        if (other === chapter) continue
        ctx.globalAlpha = alpha * turn * (other.z < chapter.z ? .36 : .09)
        ctx.beginPath()
        for (const mark of other.nodes) {
          const at = project(mark.p, 1.6)
          remember(mark, at, background)
          if (!at.visible) continue
          if (lit.has(mark.id)) accents.push(at)
          else ctx.rect(at.x - at.size, at.y - at.size, at.size * 2, at.size * 2)
        }
        ctx.fill()
      }
      ctx.fillStyle = theme.accent
      ctx.globalAlpha = alpha * turn
      for (const at of accents) ctx.fillRect(at.x - at.size, at.y - at.size, at.size * 2, at.size * 2)
    }

    // 同色同线型合并描边。跨章的两条路线在 15° 内交叉淡化。
    const batches = new Map<number, Vec3[][]>()
    function add(group: number, route: Vec3[]) {
      if (!batches.has(group)) batches.set(group, [])
      batches.get(group)!.push(route)
    }
    for (const e of chapter.edges) {
      const hot = bright.has(e)
      const dashed = !e.dag || (e.redundant && !redundant)
      if (dashed && !hot) continue
      const group = (hot ? HOT : 0) | (dashed ? DASHED : 0)
      if (!e.cross) add(group, e.route)
      else {
        if (turn < 1 && e.ghostRoute) add(group | SHADOW, e.ghostRoute)
        if (turn) add(group | ARC, e.route)
      }
    }
    if (turn && bright.size) for (const e of chapter.outgoing) {
      if (bright.has(e)) add(HOT | DASHED | ARC, e.route)
    }
    for (const [group, routes] of batches) {
      const hot = group & HOT
      const opacity = group & SHADOW ? 1 - turn : group & ARC ? turn : 1
      ctx.globalAlpha = alpha * opacity * (hot ? .9 : lit.size ? .15 : .5)
      ctx.strokeStyle = hot ? theme.accent : theme.muted
      ctx.lineWidth = (theme.style === 'constructivist' ? 1.6 : 1) + (hot ? .7 : 0)
      ctx.setLineDash(group & DASHED ? [4, 4] : [])
      ctx.beginPath()
      for (const route of routes) {
        const a = project(route[0]), b = project(route[1]), c = project(route[2]), d = project(route[3])
        if (Math.max(a.depth, b.depth, c.depth, d.depth) >= cam.focal) continue
        const jitter = theme.style === 'sketch' ? Math.sin(route[0][0] + route[3][1]) * 1.8 : 0
        ctx.moveTo(a.x, a.y)
        ctx.bezierCurveTo(b.x + jitter, b.y - jitter, c.x - jitter, c.y + jitter, d.x, d.y)
      }
      ctx.stroke()
    }
    function drawMark(mark: Mark, opacity: number) {
      const at = project(mark.p, mark.radius)
      remember(mark, at, targets)
      if (!at.visible) return
      const hot = lit.has(mark.node.id)
      ctx.globalAlpha = alpha * opacity * (lit.size && !hot ? .35 : 1)
      ctx.fillStyle = hot || mark.node.main ? theme.accent : theme.ink
      shape(ctx, mark.node.kind, at)
    }
    if (turn < 1) for (const mark of chapter.ghosts) drawMark(mark, .65 * (1 - turn))
    for (const mark of chapter.nodes) drawMark(mark, 1)
  }

  function rotate(dx: number, dy: number) {
    view.yaw = clamp(view.yaw + dx, -70 * rad, 70 * rad)
    view.pitch = clamp(view.pitch + dy, -35 * rad, 35 * rad)
  }

  function draw(now: number) {
    raf = 0
    const dt = Math.max(0, now - last)
    last = now
    if (vx || vy) {
      const decay = Math.exp(-dt / 130)
      rotate(vx * 130 * (1 - decay), vy * 130 * (1 - decay))
      vx *= decay
      vy *= decay
      if (Math.hypot(vx, vy) < .00001) vx = vy = 0
    }
    positions.clear()
    targets.length = background.length = 0
    ctx.clearRect(0, 0, width, height)
    if (transition) {
      const { from, start } = transition
      const u = clamp((now - start) / (reduced.matches ? 150 : 400), 0, 1)
      const t = reduced.matches || u === 1 ? u : 1 - (1 + 9 * u) * Math.exp(-9 * u)
      if (reduced.matches) {
        paint(camera(from, from, 1, width, height), from.chapter, 1 - t, false, true)
        paint(camera(view, view, 1, width, height), view.chapter, t, true, true)
      } else {
        const cam = camera(from, view, t, width, height)
        const change = from.chapter !== view.chapter
        if (change) paint(cam, from.chapter, 1 - t, false, false)
        paint(cam, view.chapter, change ? t : 1, true, true)
      }
      if (u === 1) transition = null
    } else {
      paint(camera(view, view, 1, width, height), view.chapter, 1, true, true)
    }
    events.frame(id => positions.get(id) ?? null)
    if (transition || vx || vy) invalidate()
    else if (!drag) events.settled(pointer)
  }

  function moveTo(next: View) {
    hover()
    vx = vy = 0
    transition = positions.size ? { from: view, start: performance.now() } : null
    view = next
    invalidate()
  }

  function pick(x: number, y: number) {
    return nearest(targets, x, y) ?? nearest(background, x, y)
  }

  function nearest(marks: Mark[], x: number, y: number) {
    let best: Mark | undefined, distance = Infinity
    for (const mark of marks) {
      const at = positions.get(mark.id)!
      const d = (at.x - x) ** 2 + (at.y - y) ** 2
      if (d <= Math.max(7, at.size + 3) ** 2 && d <= distance) {
        best = mark
        distance = d
      }
    }
    return best
  }

  let space = false
  let pointer: { x: number; y: number } | undefined
  let drag: { pointer: number; x: number; y: number; time: number; pan: boolean; moved: boolean; dx: number; dy: number } | null = null
  window.addEventListener('keydown', e => { if (e.code === 'Space') space = true }, { signal })
  window.addEventListener('keyup', e => { if (e.code === 'Space') space = false }, { signal })
  window.addEventListener('blur', () => { space = false }, { signal })
  canvas.addEventListener('pointerdown', e => {
    if (!view || drag || e.button > 1) return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    vx = vy = 0
    drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, pan: space || e.button === 1, moved: false, dx: 0, dy: 0 }
  }, { signal })
  canvas.addEventListener('pointermove', e => {
    if (!drag) {
      const x = e.offsetX, y = e.offsetY
      if (!pointer || Math.hypot(x - pointer.x, y - pointer.y) >= 16) {
        pointer = { x, y }
        if (view.chapter.nodes.length + view.chapter.ghosts.length > denseChapter) invalidate()
      }
      return hover(pick(x, y))
    }
    pointer = undefined
    if (e.pointerId !== drag.pointer) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    if (!drag.moved && dx * dx + dy * dy < 9) return
    hover()
    transition = null
    if (drag.pan) {
      view.x += dx
      view.y += dy
    } else {
      const dt = Math.max(8, e.timeStamp - drag.time)
      rotate(dx * .005, dy * .005)
      drag.dx = dx * .005 / dt
      drag.dy = dy * .005 / dt
    }
    Object.assign(drag, { moved: true, x: e.clientX, y: e.clientY, time: e.timeStamp })
    invalidate()
  }, { signal })
  canvas.addEventListener('pointerup', e => {
    if (drag?.pointer !== e.pointerId) return
    const ended = drag
    drag = null
    if (!ended.moved && !ended.pan) {
      const hit = pick(e.offsetX, e.offsetY)
      if (hit) events.activate(hit.node.id)
    } else if (!reduced.matches && e.timeStamp - ended.time < 80) {
      vx = ended.dx
      vy = ended.dy
      last = performance.now()
    }
    invalidate()
  }, { signal })
  canvas.addEventListener('lostpointercapture', e => {
    if (drag?.pointer === e.pointerId) { drag = null; invalidate() }
  }, { signal })
  canvas.addEventListener('pointerleave', () => {
    if (pointer) invalidate()
    pointer = undefined
    hover()
  }, { signal })
  canvas.addEventListener('dblclick', e => {
    if (view && !pick(e.offsetX, e.offsetY)) moveTo(home(view.chapter))
  }, { signal })
  canvas.addEventListener('wheel', e => {
    if (!view) return
    e.preventDefault()
    hover()
    const zoom = clamp(view.zoom * Math.exp(-e.deltaY * .0015), .2, 12)
    view.x = mix(e.offsetX - width / 2, view.x, zoom / view.zoom)
    view.y = mix(e.offsetY - height / 2, view.y, zoom / view.zoom)
    view.zoom = zoom
    invalidate()
  }, { signal, passive: false })

  return {
    setData(nodes, layout) {
      hover()
      const data = chapters(nodes, layout)
      book = data.book
      incident = data.incident
      view = home(book.get(view?.chapter.slab) ?? book.get(layout.slabs[0].slab)!)
      transition = null
      vx = vy = 0
      highlight()
    },
    focusSlab(slab) {
      const chapter = book.get(slab)
      if (chapter && chapter !== view.chapter) moveTo({ ...home(chapter), yaw: view.yaw, pitch: view.pitch })
    },
    front() { moveTo(home(view.chapter)) },
    highlight(nodes, edges) { selected = nodes; mode = edges; highlight() },
    setOptions(o) { redundant = o.redundant; invalidate() },
    setTheme(t) { theme = t; invalidate() },
    resize(w, h, dpr) {
      width = w
      height = h
      const ratio = Math.min(2, dpr)
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      invalidate()
    },
    dispose() { listeners.abort(); cancelAnimationFrame(raf) },
  }
}
