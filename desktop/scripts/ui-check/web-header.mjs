import assert from 'node:assert/strict'

export function checkWebHeader({ header, name, host, strip, segments, close }) {
  const inside = (outer, inner) => inner.left >= outer.left && inner.right <= outer.right
    && inner.top >= outer.top && inner.bottom <= outer.bottom
  for (const line of [name, host]) {
    assert(line.width > 0 && inside(header, line) && line.right <= strip.left, `标题越界或与分段重叠 ${JSON.stringify(line)}`)
  }
  assert(name.bottom <= host.top, '站名与主机名重叠')
  assert(inside(header, strip) && strip.right <= close.left, `分段越界或与关闭重叠 ${JSON.stringify(strip)}`)
  assert.equal(segments.length, 6)
  for (const [i, segment] of segments.entries()) {
    assert(inside(strip, segment) && segment.width >= 25 && segment.height >= 26 && segment.hit, `分段不可用 ${i}`)
    if (i) assert(segments[i - 1].right <= segment.left, `分段重叠 ${i}`)
  }
  assert(inside(header, close) && close.width >= 30 && close.height >= 32 && close.hit, `关闭越界或不可用 ${JSON.stringify(close)}`)
}
