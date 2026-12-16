import assert from 'node:assert/strict'

export function checkWebHeader({ style, header, title, name, host, strip, segments, close }) {
  const inside = (outer, inner) => inner.left >= outer.left && inner.right <= outer.right
    && inner.top >= outer.top && inner.bottom <= outer.bottom
  const sameRow = (a, b) => a.bottom > b.top && b.bottom > a.top
  const narrow = header.width <= ({ sketch: 470, constructivist: 400 }[style] ?? 372)
  assert(inside(header, title), '标题越界')
  for (const line of [name, host]) {
    assert(line.width > 0 && line.height > 0 && inside(title, line), `文字越界 ${JSON.stringify(line)}`)
  }
  assert(inside(header, strip), '分段越界')
  assert(inside(header, close) && close.width >= 30 && close.height >= 32 && close.hit, `关闭越界或不可用 ${JSON.stringify(close)}`)
  if (!narrow) {
    assert(strip.right <= title.left && title.right <= close.left && sameRow(strip, title) && sameRow(title, close), '宽栏应为分段、标题、关闭')
    assert(name.bottom <= host.top, '站名应在主机名上方')
  } else {
    assert(name.right <= host.left && sameRow(name, host), '窄栏站名与主机名应并排')
    if (style === 'sketch') {
      assert(sameRow(title, close) && title.right <= close.left && Math.max(title.bottom, close.bottom) <= strip.top, '窄栏贴纸应在标题与关闭下方')
    } else {
      assert(sameRow(strip, close) && strip.right <= close.left && Math.max(strip.bottom, close.bottom) <= title.top, '窄栏标题应在分段与关闭下方')
    }
  }
  assert.equal(segments.length, 6)
  for (const [i, segment] of segments.entries()) {
    assert(inside(strip, segment), `分段越界 ${i} ${JSON.stringify({ strip, segment })}`)
    assert(segment.width >= 25 && segment.height >= 26, `分段过小 ${i} ${JSON.stringify(segment)}`)
    assert(segment.hit, `分段中心不可点击 ${i} ${JSON.stringify(segment)}`)
    if (i) assert(segments[i - 1].right <= segment.left, `分段重叠 ${i}`)
  }
}
