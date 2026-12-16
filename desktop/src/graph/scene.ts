import type { LayoutResult, Vec3 } from './layout.ts'
import type { NodeKind } from './types.ts'

// line：面板边线的颜色；font：标签的字体，用来量标签宽度。
export type SceneTheme = { ink: string; muted: string; accent: string; paper: string; style: string; dark: boolean; line?: string; font?: string }
export type Projected = { x: number; y: number; depth: number; visible: boolean; size: number; alpha?: number }
export const denseChapter = 40
/** 转动后每章一张纸，这个 id 投影到纸的左上角，章名贴在那里；后面加 + 是右上角，章名顺着这条上沿写。 */
export const sheetId = (slab: number) => 'sheet:' + slab
export type SceneEvents = {
  hover(id: string | null, at?: Projected): void
  activate(id: string): void
  frame(project: (id: string) => Projected | null): void
  settled(pointer?: { x: number; y: number }): void
}
type SceneNode = { id: string; kind: NodeKind; weight?: number; main?: boolean; label?: string }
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

// p 是布局坐标，q 是纸面坐标：原点在纸中心，单位是正视时的像素，z 是这一章的景深。
type Edge = LayoutResult['edges'][number] & { page: Vec3[]; shadow?: Vec3[] }
type Mark = { id: string; node: SceneNode; slab: number; p: Vec3; q: Vec3; radius: number; loose: boolean; tag: number }
type Chapter = {
  slab: number; index: number; depth: number
  nodes: Mark[]; ghosts: Mark[]; edges: Edge[]; outgoing: Edge[]
  map(p: Vec3): Vec3
}
type View = { chapter: Chapter; yaw: number; pitch: number; zoom: number; x: number; y: number }
const HOT = 1, DASHED = 2, SHADOW = 4, ARC = 8
const rad = Math.PI / 180
// pad：内容到面板边的留白；rim：点心左边给图形留的宽度；lean：转动后附带的俯视角。
const pad = 28, rim = 10, lean = 18 * rad
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const home = (chapter: Chapter): View => ({ chapter, yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0 })

function chapters(nodes: SceneNode[], layout: LayoutResult) {
  const book = new Map<number, Chapter>()
  const order = [...layout.slabs].sort((a, b) => a.z - b.z).map(({ slab }, index): Chapter =>
    ({ slab, index, depth: 0, nodes: [], ghosts: [], edges: [], outgoing: [], map: p => p }))
  for (const chapter of order) book.set(chapter.slab, chapter)
  const incident = new Map<string, Edge[]>()
  for (const { id } of nodes) incident.set(id, [])
  const edges = layout.edges.map((edge): Edge => ({ ...edge, page: edge.route }))
  for (const edge of edges) {
    book.get(layout.nodes[edge.to].slab)!.edges.push(edge)
    if (edge.cross) book.get(layout.nodes[edge.from].slab)!.outgoing.push(edge)
    incident.get(edge.from)!.push(edge)
    incident.get(edge.to)!.push(edge)
  }
  const marks = new Map<string, Mark>()
  for (const node of nodes) {
    const { id, kind, main } = node
    const { p, slab, loose } = layout.nodes[id]
    const base = kind === 'theorem' ? 6 : kind === 'lemma' ? 3 : 4
    const uses = node.weight ?? incident.get(id)!.filter(edge => edge.from === id).length
    const radius = base + Math.min(2, Math.log2(1 + uses) / 2) + (main ? 2 : 0)
    const mark = { id, node, slab, p, q: p, radius, loose: !!loose, tag: radius }
    marks.set(id, mark)
    book.get(slab)!.nodes.push(mark)
  }
  for (const { id, of, p, slab } of layout.ghosts) {
    book.get(slab)!.ghosts.push({ ...marks.get(of)!, id, slab, p, q: p, loose: false })
  }
  return { book, order, incident, edges, marks }
}

// 把一章排进一张和面板一样大的纸：有边的节点照分层图放大到撑满，没有边的在下面排成紧凑的一块。
function place(chapter: Chapter, width: number, height: number, em: number) {
  const tied = [...chapter.ghosts, ...chapter.nodes.filter(m => !m.loose)]
  const loose = chapter.nodes.filter(m => m.loose)
  const usableW = width - 2 * pad, usableH = height - 2 * pad
  const line = em * 1.5, pitch = Math.min(36, Math.round(em * 2.1)), gutter = em * 1.75

  let column = rim + gutter
  for (const m of loose) column = Math.max(column, rim + m.tag + gutter)
  const most = Math.max(1, Math.floor((usableW + gutter) / column))
  const between = tied.length && loose.length ? 2 * pitch : 0

  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
  const rows = new Map<number, [number, number, number]>()
  for (const { p: [x, y] } of tied) {
    left = Math.min(left, x); right = Math.max(right, x)
    bottom = Math.min(bottom, y); top = Math.max(top, y)
    const row = rows.get(y)
    if (row) { row[0] = Math.min(row[0], x); row[1] = Math.max(row[1], x); row[2]++ }
    else rows.set(y, [x, x, 1])
  }
  let stepX = 0
  for (const [from, to, count] of rows.values()) if (count > 1) { stepX = (to - from) / (count - 1); break }
  const stepY = rows.size > 1 ? (top - bottom) / (rows.size - 1) : 0
  let sx = 1, sy = 1, graphW = 0, graphH = 0
  // 分层图放大到先碰到宽或高为止，下面给没有边的那一块留出 lanes 行。
  function fit(lanes: number) {
    sx = Infinity
    for (const m of tied) if (m.p[0] > left) sx = Math.min(sx, (usableW - rim - m.tag) / (m.p[0] - left))
    // 列距不超过可用宽度的三分之一、层距不超过可用高度的 2/7，两三个节点的小图不至于撑得很空。
    if (stepX) sx = Math.min(sx, usableW / 3 / stepX)
    if (stepY) {
      const room = Math.max(usableH * .4, usableH - line - between - Math.max(0, lanes - 1) * pitch)
      sy = Math.min(room / (top - bottom), usableH / 3.5 / stepY, stepX ? sx * stepX * .8 / stepY : Infinity)
      if (stepX) sx = Math.min(sx, sy * stepY * 2.2 / stepX)
    }
    if (sx === Infinity) sx = 1
    graphW = 0
    for (const m of tied) graphW = Math.max(graphW, rim + (m.p[0] - left) * sx + m.tag)
    graphH = (top - bottom) * sy
  }
  let lanes = Math.ceil(loose.length / most)
  if (tied.length) fit(lanes)
  if (loose.length) {
    // 上面有分层图时和它差不多宽，把高度让给图；整章都没有边时排成约 5:2 的一块。
    const wide = tied.length ? Math.floor((Math.max(graphW, usableW / 2) + gutter) / column)
      : Math.ceil(Math.sqrt(loose.length * pitch * 2.5 / column))
    const next = Math.ceil(loose.length / clamp(wide, 1, most))
    if (tied.length && next !== lanes) fit(next)
    lanes = next
  }
  const columns = Math.max(1, Math.ceil(loose.length / Math.max(1, lanes)))
  const blockW = loose.length ? columns * column - gutter : 0
  // 没有边的节点太多、行距放不下时压行距，标签由标签池按碰撞取舍。
  const lane = lanes > 1 ? Math.min(pitch, (usableH - line - between - graphH) / (lanes - 1)) : pitch
  const head = (graphH + between + Math.max(0, lanes - 1) * lane) / 2
  const z = chapter.depth, gx = rim - graphW / 2, bx = rim - blockW / 2, by = head - graphH - between
  chapter.map = p => [gx + (p[0] - left) * sx, head - (top - p[1]) * sy, z]
  for (const m of tied) m.q = chapter.map(m.p)
  loose.forEach((m, i) => { m.q = [bx + i % columns * column, by - Math.floor(i / columns) * lane, z] })
}

// 绕聚焦章的纸心转动。正视时一像素就是一像素；一转动就略微俯视并退后，前后各章的上沿错开成一叠。
function camera(from: View, to: View, t: number, width: number, height: number) {
  const yaw = mix(from.yaw, to.yaw, t), tilt = mix(from.pitch, to.pitch, t)
  const angle = Math.min(1, Math.hypot(yaw, tilt) / (15 * rad))
  const turn = angle * angle * (3 - 2 * angle)
  const pitch = tilt + lean * turn
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
  const z0 = mix(from.chapter.depth, to.chapter.depth, t)
  const scale = 1 - .4 * turn
  const focal = height / (2 * Math.tan((1 + 14 * turn) * rad))
  const zoom = mix(from.zoom, to.zoom, t)
  const x0 = width / 2 + mix(from.x, to.x, t), y0 = height / 2 + mix(from.y, to.y, t)
  function project(p: Vec3, radius = 0): Projected {
    const x = p[0], y = p[1], z = p[2] - z0
    const rz = z * cy - x * sy
    const depth = (rz * cp + y * sp) * scale
    const k = focal / (focal - depth)
    const px = x0 + (x * cy + z * sy) * scale * k * zoom
    const py = y0 - (y * cp - rz * sp) * scale * k * zoom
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
  let book = new Map<number, Chapter>(), order: Chapter[] = [], incident = new Map<string, Edge[]>()
  let edges: Edge[] = [], marks = new Map<string, Mark>(), view: View
  let stale = true
  let transition: { from: View; start: number } | null = null
  let vx = 0, vy = 0, last = 0, raf = 0
  let hovered: string | null = null, selected: ReadonlySet<string> = new Set(), mode: Highlight = 'none'
  const lit = new Set<string>(), bright = new Set<Edge>()
  const positions = new Map<string, Projected>()
  const targets: Mark[] = [], background: Mark[] = []
  const heads: number[] = []

  function invalidate() {
    if (!raf && view && theme && width && height) raf = requestAnimationFrame(draw)
  }

  // 面板大小、字号或数据变了才重排，一帧最多一次。
  function arrange() {
    stale = false
    let em = 16
    const font = theme.font
    if (font) {
      ctx.font = font
      em = parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '16')
    }
    for (const mark of marks.values()) {
      const label = font && mark.node.label
      mark.tag = mark.radius + (label ? 12 + Math.ceil(ctx.measureText(label).width) : 0)
    }
    // 景深随章数收紧，转到最斜时整叠纸仍在面板里。
    const gap = clamp(Math.round(.9 * width / Math.max(1, order.length - 1)), 48, 170)
    for (const chapter of order) {
      chapter.depth = chapter.index * gap
      for (const ghost of chapter.ghosts) ghost.tag = marks.get(ghost.node.id)!.tag
      place(chapter, width, height, em)
    }
    for (const edge of edges) {
      const a = marks.get(edge.from)!, b = marks.get(edge.to)!
      const { map } = book.get(b.slab)!
      if (!edge.cross) { edge.page = edge.route.map(map); continue }
      edge.shadow = edge.ghostRoute?.map(map)
      // 跨章的线垂直穿出两张纸，夹在两个端点之间，不会甩到画面外。
      const dz = (b.q[2] - a.q[2]) / 3
      edge.page = [a.q, [a.q[0], a.q[1], a.q[2] + dz], [b.q[0], b.q[1], b.q[2] - dz], b.q]
    }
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

  function paint(cam: ReturnType<typeof camera>, chapter: Chapter, alpha: number, active: boolean, stack: boolean) {
    const { project, turn, focal } = cam
    const sketch = theme.style === 'sketch'
    const accents: Projected[] = []
    const remember = (mark: Mark, at: Projected, hits: Mark[]) => {
      if (!active) return
      positions.set(mark.id, at)
      if (at.visible) hits.push(mark)
    }

    // 一章一张纸，用面板自己的面和边。away > 0 在聚焦章后面，由远到近一张盖一张；< 0 在前面，只留淡淡一层。
    const hw = width / 2 - rim, hh = height / 2 - rim
    function sheet(other: Chapter, away: number) {
      const z = other.depth
      const corners = [project([-hw, hh, z]), project([hw, hh, z]), project([hw, -hh, z]), project([-hw, -hh, z])]
      if (corners.some(c => c.depth >= focal)) return
      const fade = away > 0 ? Math.max(.4, 1 - away * .1) : .55 ** -away
      ctx.beginPath()
      ctx.moveTo(corners[0].x, corners[0].y)
      corners.forEach((c, i) => {
        const next = corners[(i + 1) % 4]
        // 铅笔草稿的纸边带一点手抖。
        const shake = sketch ? Math.sin(other.index * 7 + i * 3) * 1.5 : 0
        if (shake) ctx.lineTo((c.x + next.x) / 2 + shake, (c.y + next.y) / 2 - shake)
        ctx.lineTo(next.x, next.y)
      })
      if (away >= 0) {
        ctx.fillStyle = theme.paper
        ctx.globalAlpha = alpha * turn * (away ? .6 : .82)
        ctx.fill()
      }
      ctx.fillStyle = theme.ink
      ctx.globalAlpha = alpha * turn * (away < 0 ? .025 : .04) * fade
      ctx.fill()
      ctx.strokeStyle = theme.line ?? theme.muted
      ctx.globalAlpha = alpha * turn * fade * (away ? .8 : 1)
      ctx.lineWidth = sketch ? 1.3 : 1
      ctx.setLineDash([])
      ctx.stroke()
      if (active) {
        positions.set(sheetId(other.slab), { ...corners[0], alpha: turn * fade })
        positions.set(sheetId(other.slab) + '+', corners[1])
      }
      if (!away) return
      ctx.fillStyle = theme.muted
      ctx.globalAlpha = alpha * turn * fade * (away > 0 ? .75 : .5)
      ctx.beginPath()
      for (const mark of other.nodes) {
        const at = project(mark.q, 2)
        remember(mark, at, background)
        if (!at.visible) continue
        if (lit.has(mark.id)) accents.push(at)
        else ctx.rect(at.x - at.size, at.y - at.size, at.size * 2, at.size * 2)
      }
      ctx.fill()
    }
    const layers = stack && turn > 0
    if (layers) for (const other of order) {
      if (other.index > chapter.index) break
      sheet(other, chapter.index - other.index)
    }

    // 同色同线型合并描边。跨章的两条路线在 15° 内交叉淡化。
    const batches = new Map<number, { routes: Vec3[][]; ends: number[] }>()
    function add(group: number, route: Vec3[], end: number) {
      if (!batches.has(group)) batches.set(group, { routes: [], ends: [] })
      const batch = batches.get(group)!
      batch.routes.push(route)
      batch.ends.push(end)
    }
    for (const e of chapter.edges) {
      const hot = bright.has(e)
      const dashed = !e.dag || (e.redundant && !redundant)
      if (dashed && !hot) continue
      const group = (hot ? HOT : 0) | (dashed ? DASHED : 0)
      const end = marks.get(e.to)!.radius
      if (!e.cross) add(group, e.page, end)
      else {
        if (turn < 1 && e.shadow) add(group | SHADOW, e.shadow, end)
        if (turn) add(group | ARC, e.page, end)
      }
    }
    if (turn && bright.size) for (const e of chapter.outgoing) {
      if (bright.has(e)) add(HOT | DASHED | ARC, e.page, 2)
    }
    const anchors: Projected[] = []
    for (const [group, { routes, ends }] of batches) {
      const hot = group & HOT
      const opacity = group & SHADOW ? 1 - turn : group & ARC ? turn : 1
      ctx.globalAlpha = alpha * opacity * (hot ? .9 : lit.size ? .15 : .55)
      ctx.strokeStyle = hot ? theme.accent : theme.muted
      ctx.lineWidth = (theme.style === 'constructivist' ? 1.6 : 1.1) + (hot ? .7 : 0)
      ctx.setLineDash(group & DASHED ? [4, 4] : [])
      ctx.beginPath()
      heads.length = 0
      routes.forEach((route, i) => {
        const a = project(route[0]), b = project(route[1]), c = project(route[2]), d = project(route[3], ends[i])
        if (Math.max(a.depth, b.depth, c.depth, d.depth) >= focal) return
        const jitter = sketch ? Math.sin(route[0][0] + route[3][1]) * 1.8 : 0
        ctx.moveTo(a.x, a.y)
        ctx.bezierCurveTo(b.x + jitter, b.y - jitter, c.x - jitter, c.y + jitter, d.x, d.y)
        if (group & ARC && !hot) anchors.push(a)
        // 箭头贴着用到它的那个节点，顺着曲线末端的方向。
        let ux = d.x - c.x, uy = d.y - c.y, length = Math.hypot(ux, uy)
        if (length < 1) { ux = d.x - a.x; uy = d.y - a.y; length = Math.hypot(ux, uy) }
        if (length < 1) return
        heads.push(d.x - ux / length * (d.size + 2.5), d.y - uy / length * (d.size + 2.5), ux / length, uy / length)
      })
      ctx.stroke()
      ctx.setLineDash([])
      ctx.beginPath()
      for (let i = 0; i < heads.length; i += 4) {
        const x = heads[i], y = heads[i + 1], ux = heads[i + 2], uy = heads[i + 3]
        ctx.moveTo(x - ux * 10 - uy * 4, y - uy * 10 + ux * 4)
        ctx.lineTo(x, y)
        ctx.lineTo(x - ux * 10 + uy * 4, y - uy * 10 - ux * 4)
      }
      ctx.stroke()
    }
    // 跨章线另一头的点可能被近处的纸盖住，在线上面再点一次。
    if (anchors.length) {
      ctx.fillStyle = theme.muted
      ctx.globalAlpha = alpha * turn * (lit.size ? .3 : .85)
      for (const at of anchors) ctx.fillRect(at.x - 2, at.y - 2, 4, 4)
    }
    function drawMark(mark: Mark, opacity: number) {
      const at = project(mark.q, mark.loose ? mark.radius * .8 : mark.radius)
      remember(mark, at, targets)
      if (!at.visible) return
      const hot = lit.has(mark.node.id)
      ctx.globalAlpha = alpha * opacity * (lit.size && !hot ? .35 : 1)
      ctx.fillStyle = hot || mark.node.main ? theme.accent : mark.loose ? theme.muted : theme.ink
      shape(ctx, mark.node.kind, at)
    }
    if (turn < 1) for (const mark of chapter.ghosts) drawMark(mark, .65 * (1 - turn))
    for (const mark of chapter.nodes) drawMark(mark, 1)

    if (layers) for (let i = chapter.index + 1; i < order.length && i <= chapter.index + 3; i++) sheet(order[i], chapter.index - i)
    ctx.fillStyle = theme.accent
    ctx.globalAlpha = alpha * turn
    for (const at of accents) ctx.fillRect(at.x - at.size, at.y - at.size, at.size * 2, at.size * 2)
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
    if (stale) arrange()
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
      ;({ book, order, incident, edges, marks } = data)
      view = home(book.get(view?.chapter.slab) ?? order[0])
      transition = null
      vx = vy = 0
      stale = true
      highlight()
    },
    focusSlab(slab) {
      const chapter = book.get(slab)
      if (chapter && chapter !== view.chapter) moveTo({ ...home(chapter), yaw: view.yaw, pitch: view.pitch })
    },
    front() { moveTo(home(view.chapter)) },
    highlight(nodes, edges) { selected = nodes; mode = edges; highlight() },
    setOptions(o) { redundant = o.redundant; invalidate() },
    setTheme(t) { stale ||= t.font !== theme?.font; theme = t; invalidate() },
    resize(w, h, dpr) {
      stale ||= w !== width || h !== height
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
