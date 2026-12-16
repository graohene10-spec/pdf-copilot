const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)] }

function estimateSkew(rec) {
  const slopes = []
  for (const line of rec.lines) {
    const ws = line.words.filter(w => w[4] > 0)
    if (ws.length < 6) continue
    const xs = ws.map(w => w[1] + w[3] / 2), ys = ws.map(w => w[2] + w[4])
    if (Math.max(...xs) - Math.min(...xs) < rec.w * .3) continue
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length
    let num = 0, den = 0
    for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2 }
    slopes.push(num / den)
  }
  return slopes.length >= 3 ? Math.atan(median(slopes)) : 0
}

const sep = /^[，,·．。、]$/
function postFix(items) {
  const out = items.map(it => ({ ...it }))
  for (const it of out) {
    let s = it.str
    if (/\d/.test(s) && /^[(（]?[\dlIO|o.,，·．]+[)）]?[.:：]?$/.test(s)) {
      s = s.replace(/[lI|]/g, '1').replace(/[Oo]/g, '0')
      s = s.replace(/(?<=\d)[·．](?=\d)/g, '.').replace(/^([(（]?\d+)[,，](?=\d)/, '$1.')
      s = s.replace(/(?<=\d)[·．]$/, '.')
    }
    it.str = s
  }
  for (let i = 1; i < out.length; i++) {
    const p = out[i - 1], c = out[i]
    if (/^[·．]$/.test(c.str) && /\d$/.test(p.str) && p.transform[5] === c.transform[5] && c.transform[4] - (p.transform[4] + p.width) < c.height * .5) c.str = '.'
  }
  for (let i = 1; i + 1 < out.length; i++) {
    const p = out[i - 1], c = out[i], n = out[i + 1]
    if (!sep.test(c.str) || p.transform[5] !== c.transform[5] || n.transform[5] !== c.transform[5]) continue
    const h = c.height, gap1 = c.transform[4] - (p.transform[4] + p.width), gap2 = n.transform[4] - (c.transform[4] + c.width)
    let k = i - 1, dotted = false
    while (k >= 0 && /^[\d.．·]+$/.test(out[k].str) && out[k].transform[5] === c.transform[5]) { if (/[.．·]/.test(out[k].str)) dotted = true; k-- }
    if (/\d$/.test(p.str) && /^\d/.test(n.str) && gap1 < h * .5 && gap2 < h * (dotted ? .2 : .5)) c.str = '.'
  }
  return out
}

export function postFixGlyphs(items) {
  const out = postFix(items)
  for (const it of out) {
    it.str = it.str.replace(/(?<=\d)彐(?=\d|[)）]|$)/g, '.1')
      .replace(/(^|[(（])L(?=\d)/g, '$11.').replace(/(^|[(（])&(?=\d)/g, '$18.')
  }
  const near = (a, b) => a.transform[5] === b.transform[5] && b.transform[4] - (a.transform[4] + a.width) < a.height * .5
  for (let i = 0; i < out.length; i++) {
    const p = out[i - 1], c = out[i], n = out[i + 1]
    if (c.str === '彐' && p && near(p, c) && /\d$/.test(p.str)) c.str = '.1'
    else if ((c.str === 'L' || c.str === '&') && n && near(c, n) && /^\d/.test(n.str) &&
      (!p || p.transform[5] !== c.transform[5] || /[(（]$|\p{Script=Han}$/u.test(p.str))) c.str = c.str === 'L' ? '1.' : '8.'
  }
  return out
}

function linesOf(rec, width, height) {
  const skew = rec.angle ? 0 : estimateSkew(rec)
  const cos = Math.cos(skew), sin = Math.sin(skew)
  const sx = width / rec.w, sy = height / rec.h
  const lines = []
  for (const line of rec.lines) {
    const words = line.words.filter(w => w[0].trim() && w[3] && w[4]).map(([str, x, y, w, h]) => {
      const dx = x + w / 2 - rec.w / 2, dy = y + h / 2 - rec.h / 2
      const text = str.trim().replace(/\s+/gu, ' ').replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, '')
      return { str: text, x: (rec.w / 2 + dx * cos + dy * sin - w / 2) * sx,
        bottom: (rec.h / 2 - dx * sin + dy * cos + h / 2) * sy, width: w * sx, height: h * sy }
    })
    if (!words.length) continue
    const heights = words.map(w => w.height)
    const h = Math.min(Math.max(...heights), 1.6 * median(heights)) * 1.03
    const y = median(words.map(w => w.bottom))
    lines.push(postFixGlyphs(words.map(w => ({
      str: w.str, width: w.width, height: h, transform: [h, 0, 0, h, w.x, y],
    }))))
  }
  return { lines, angle: rec.angle ? rec.angle * Math.PI / 180 : skew }
}

const left = item => item.transform[4]
const bottom = item => item.transform[5]
const right = item => left(item) + item.width
const number = /^(?:[（(]?\d+(?:\.\d+)+[）)]?[.:：]?|[（(]\d+[）)])$/

function* numbers(line) {
  for (let i = 0; i < line.length;) {
    const start = i++
    if (!/^[（(\d][\d.）):：]*$/.test(line[start].str)) continue
    while (i < line.length && /^[\d.）)]+$/.test(line[i].str) &&
      left(line[i]) - right(line[i - 1]) < line[i].height * .5 && !/[）)]$/.test(line[i - 1].str)) i++
    const run = line.slice(start, i)
    if (number.test(run.map(w => w.str).join(''))) yield run
  }
}

function mergeNumbers(primary, secondary) {
  const lines = primary.map(line => [...line])
  for (const line of secondary) for (const run of numbers(line)) {
    const first = run[0], x = left(first), end = right(run.at(-1)), y = bottom(first)
    const distance = row => Math.abs(bottom(row[0]) - y)
    let row
    for (const candidate of lines) {
      if (distance(candidate) < first.height * .55 && (!row || distance(candidate) < distance(row))) row = candidate
    }
    if (!row) {
      const next = lines.findIndex(other => bottom(other[0]) > y)
      lines.splice(next < 0 ? lines.length : next, 0, run)
      continue
    }
    const overlaps = w => Math.min(end, right(w)) - Math.max(x, left(w)) > .25 * Math.min(w.width, end - x)
    const old = row.filter(overlaps)
    if (old.length && ([...numbers(row)].some(group => group.some(overlaps)) ||
      old.some(w => /[\p{Script=Han}a-zA-Z]{2}/u.test(w.str)))) continue
    const index = row.findIndex(w => overlaps(w) || left(w) >= end)
    row.splice(index < 0 ? row.length : index, old.length, ...run)
  }
  return lines
}

export function ocrContent(primary, secondary, viewport, lang) {
  const { width, height } = viewport
  const { lines, angle } = linesOf(primary, width, height)
  const rows = secondary ? mergeNumbers(lines, linesOf(secondary, width, height).lines) : lines
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const point = (x, y) => viewport.convertToPdfPoint(width / 2 + x * cos - y * sin, height / 2 + x * sin + y * cos)
  const [cx, cy] = point(0, 0), [ax, ay] = point(1, 0)
  const dx = ax - cx, dy = ay - cy, unit = Math.hypot(dx, dy)
  const items = []
  for (const row of rows) {
    for (const [i, word] of row.entries()) {
      const next = row[i + 1]
      const space = next && /(?:[\p{Script=Latin}\d][,;:!?]?|\p{Script=Latin}\.)$/u.test(word.str) && /^[\p{Script=Latin}\d]/u.test(next.str) &&
        (!/\d$/.test(word.str) || !/^\d/.test(next.str) || left(next) - right(word) > .2 * word.height)
      const [x, y] = point(left(word) - width / 2, bottom(word) - height / 2)
      const h = word.height
      items.push({
        str: word.str + (space ? ' ' : ''), dir: 'ltr', fontName: 'ocr', hasEOL: !next,
        transform: [dx * h, dy * h, -dy * h, dx * h, x, y],
        width: (word.width + (space ? Math.max(0, left(next) - right(word)) : 0)) * unit, height: h * unit,
      })
    }
  }
  return { items, lang, styles: { ocr: { fontFamily: 'sans-serif', ascent: .85, descent: -.15, vertical: false } } }
}
