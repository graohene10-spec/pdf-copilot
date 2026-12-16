export function createOcrTrial(reader, now = () => performance.now()) {
  const samples = new Map()
  let start, pages, language, nextScroll = 0, longest = null, nativeBody, mostLetters = 0
  const trial = {
    begin(total) {
      pages = total
      start = now()
    },
    timePage(page) {
      const before = now()
      return (items, lang) => {
        const ms = now() - before
        if (lang !== language) samples.clear()
        language = lang
        const text = items.map(item => item.str).join('')
        const characters = [...text.replace(/\s/gu, '')].length
        const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
        samples.set(page, { page, ms, characters, letters })
      }
    },
    ink() {
      if (samples.size < nextScroll) return
      nextScroll += Math.ceil(pages / 3)
      const box = document.querySelector(reader + ' .pdf-scroll')
      const step = box.clientHeight / 16
      let last = now(), remaining = 16
      function move() {
        if (trial.result) return
        const top = box.scrollTop
        box.scrollTop += step
        if (box.scrollTop === top) return
        requestAnimationFrame(() => {
          const time = now()
          longest = Math.max(longest ?? 0, time - last)
          last = time
          if (--remaining) move()
        })
      }
      move()
    },
    finish(failed) {
      const totalMs = now() - start
      const rows = [...samples.values()]
      const times = rows.map(s => s.ms).sort((a, b) => a - b)
      const mid = Math.floor(times.length / 2)
      const medianMs = !times.length ? null : times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2
      const characters = rows.reduce((sum, s) => sum + s.characters, 0)
      const body = rows.filter(s => s.letters).sort((a, b) => b.letters - a.letters || b.characters - a.characters)[0]
      trial.result = { pages, scanned: rows.length, totalMs, medianMs, characters, longestMs: longest, body: body?.page, failed }
    },
    text(page, items) {
      if (trial.result.body) return
      const letters = items.map(item => item.str).join('').match(/[\p{L}\p{N}]/gu)?.length ?? 0
      if (letters > mostLetters) { mostLetters = letters; nativeBody = page }
    },
    references(links, definitions) {
      const counts = [...links].map(([page, list]) => ({ page, count: list.length }))
      const total = counts.reduce((sum, row) => sum + row.count, 0)
      counts.sort((a, b) => b.count - a.count)
      trial.index = { links: total, definitions, sources: counts.map(row => row.page), nativeBody }
    },
  }
  return trial
}

export function searchTerm(text) {
  return text.match(/\p{Script=Han}{3,6}|\p{Script=Latin}{4,18}/u)?.[0]
    ?? text.match(/[\p{L}\p{N}]{1,12}/u)?.[0]
}
