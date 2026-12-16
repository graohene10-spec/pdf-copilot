export type Vec3 = [number, number, number]
export type LayoutNode = { id: string; slab: number; order: number }
export type LayoutEdge = { from: string; to: string; dag: boolean }
export type LayoutOptions = { nodeGap: number; levelGap: number; slabGap: number }
export type LayoutInput = { nodes: LayoutNode[]; edges: LayoutEdge[]; options: LayoutOptions }
export type LayoutResult = {
  version: 1
  // loose：这一章里没有边的节点。画面按面板大小把它们另排成紧凑的一块，这里的坐标只是缺省位置。
  nodes: Record<string, { slab: number; p: Vec3; level: number; slot: number; loose?: true }>
  ghosts: { id: string; of: string; slab: number; p: Vec3 }[]
  edges: (LayoutEdge & { route: Vec3[]; ghostRoute?: Vec3[]; cross: boolean; redundant: boolean })[]
  // box = [左、下、右、上]，含影子行。y 向上，z 向读者。
  slabs: { slab: number; z: number; box: [number, number, number, number] }[]
}

type Incoming = { source: number; edge: number }

// 阅读顺序就是拓扑序。先合并较晚前置的祖先位集，已在位集中的较早前置就有另一条路径到达目标。
function reduction(incoming: Incoming[][], edgeCount: number) {
  const words = Math.ceil(incoming.length / 32)
  const ancestors = new Uint32Array(incoming.length * words)
  const redundant = new Uint8Array(edgeCount)
  for (let i = 0; i < incoming.length; i++) {
    const start = i * words
    for (const { source, edge } of incoming[i].sort((a, b) => b.source - a.source)) {
      const word = start + (source >>> 5), bit = 1 << (source & 31)
      if (ancestors[word] & bit) {
        redundant[edge] = 1
        continue
      }
      ancestors[word] |= bit
      const other = source * words
      for (let j = 0; j <= (source >>> 5); j++) ancestors[start + j] |= ancestors[other + j]
    }
  }
  return redundant
}

type Vertex = {
  id: string; order: number; row: number; x: number; center: number
  below: Vertex[]; above: Vertex[]
}

function vertex(node: LayoutNode, row: number): Vertex {
  return { id: node.id, order: node.order, row, x: 0, center: 0, below: [], above: [] }
}

function centerRow(row: Vertex[]) {
  for (let i = 0; i < row.length; i++) row[i].x = i - (row.length - 1) / 2
}

function reorder(row: Vertex[], side: 'below' | 'above') {
  for (const v of row) {
    const neighbors = v[side]
    let sum = 0
    for (const neighbor of neighbors) sum += neighbor.x
    v.center = neighbors.length ? sum / neighbors.length : v.x
  }
  row.sort((a, b) => a.center - b.center || a.order - b.order)
  centerRow(row)
}

function orderRows(rows: Vertex[][]) {
  for (const row of rows) centerRow(row)
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < rows.length; i++) reorder(rows[i], 'below')
    for (let i = rows.length - 2; i >= 0; i--) reorder(rows[i], 'above')
  }
}

// 四点依次为起点、两个控制点和终点。跨章弧线沿景深抬起，同层向前引用绕过本行。
function route(a: Vec3, b: Vec3, gap: number): Vec3[] {
  const dz = (b[2] - a[2]) / 3
  const y = dz !== 0 || a[1] === b[1] ? Math.max(a[1], b[1]) + gap : (a[1] + b[1]) / 2
  return [a, [a[0], y, a[2] + dz], [b[0], y, b[2] - dz], b]
}

export function layoutGraph({ nodes, edges, options }: LayoutInput): LayoutResult {
  const { nodeGap, levelGap, slabGap } = options
  const ordered = [...nodes].sort((a, b) => a.order - b.order)
  const index = new Map(ordered.map((node, i) => [node.id, i]))
  const incoming: Incoming[][] = ordered.map(() => [])
  const connected = new Set<string>()
  edges.forEach(({ from, to, dag }, edge) => {
    // 跨章边只在目标章的正视图里出现，新增后续章节不重排前章。
    connected.add(to)
    if (ordered[index.get(from)!].slab === ordered[index.get(to)!].slab) connected.add(from)
    if (dag) incoming[index.get(to)!].push({ source: index.get(from)!, edge })
  })
  const redundant = reduction(incoming, edges.length)
  const result: LayoutResult = { version: 1, nodes: {}, ghosts: [], edges: [], slabs: [] }
  const ghostStarts = new Map<number, Map<string, Vec3>>()
  const chapters = new Map<number, number[]>()
  ordered.forEach(({ slab }, i) => {
    if (!chapters.has(slab)) chapters.set(slab, [])
    chapters.get(slab)!.push(i)
  })

  const vertices = ordered.map(node => vertex(node, 0))
  for (const [slab, members] of chapters) {
    const rows: Vertex[][] = [], shadows = new Map<number, Vertex>()
    const isolated: Vertex[] = []
    const z = slab * slabGap
    let base = 0
    for (const i of members) {
      const v = vertices[i]
      if (!connected.has(v.id)) {
        isolated.push(v)
        continue
      }
      for (const { source } of incoming[i]) {
        const node = ordered[source]
        let from = vertices[source]
        if (node.slab !== slab) {
          if (!shadows.has(source)) shadows.set(source, vertex(node, -1))
          from = shadows.get(source)!
        }
        from.above.push(v)
        v.below.push(from)
        v.row = Math.max(v.row, from.row + 1)
      }
      // 跨章只偏移 level，y 保持章内坐标。
      for (const from of v.below) {
        if (from.row === -1) base = Math.max(base, result.nodes[from.id].level + 1 - v.row)
      }
      rows[v.row] ??= []
      rows[v.row].push(v)
    }
    const top = Math.max(0, rows.length - 1) * levelGap
    if (shadows.size) rows.unshift([...shadows.values()].sort((a, b) => a.order - b.order))
    orderRows(rows)
    let half = 0
    const starts = new Map<string, Vec3>()
    ghostStarts.set(slab, starts)
    for (const line of rows) {
      half = Math.max(half, (line.length - 1) * nodeGap / 2)
      line.forEach(({ id, x, row }, slot) => {
        const p: Vec3 = [x * nodeGap, row * levelGap, z]
        if (row === -1) {
          result.ghosts.push({ id: `ghost:${slab}:${id}`, of: id, slab, p })
          starts.set(id, p)
        } else {
          result.nodes[id] = { slab, p, level: base + row, slot }
        }
      })
    }
    let bottom = shadows.size ? -levelGap : 0
    const compact = Math.ceil(Math.sqrt(isolated.length * levelGap * 1.5 / nodeGap))
    // 网格首行与分层图隔两层，n 行共增加 n + 1 层高度。
    const minRows = Math.ceil((2 * half / 3 - top + bottom) / levelGap) - 1
    const columns = minRows > 1 ? Math.min(compact, Math.max(1, Math.floor(isolated.length / minRows))) : compact
    for (let i = 0; i < isolated.length; i += columns) {
      const line = isolated.slice(i, i + columns)
      if (i) bottom -= levelGap
      else if (rows.length) bottom -= 2 * levelGap
      centerRow(line)
      half = Math.max(half, (line.length - 1) * nodeGap / 2)
      line.forEach(({ id, x }, slot) => {
        result.nodes[id] = { slab, p: [x * nodeGap, bottom, z], level: base, slot, loose: true }
      })
    }
    result.slabs.push({ slab, z, box: [-half, bottom, half, top] })
  }
  result.edges = edges.map(({ from, to, dag }, i) => {
    const a = result.nodes[from], b = result.nodes[to]
    const cross = a.slab !== b.slab
    const ghost = cross && dag && ghostStarts.get(b.slab)!.get(from)!
    return {
      from, to, dag, cross, redundant: !!redundant[i],
      route: route(a.p, b.p, levelGap),
      ...(ghost && { ghostRoute: route(ghost, b.p, levelGap) }),
    }
  })
  return result
}
