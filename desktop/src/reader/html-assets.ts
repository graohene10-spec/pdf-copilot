import { library } from '../sdk'
import { htmlTree, imagePath, localAsset } from '../document/html'

/** 两个视图各自持有资源，切换或关闭时可取消。限制同时读取的数目和总字节数。 */
export function htmlAssets(id: string, isolated = false) {
  const urls = new Map<string, Promise<string>>()
  let alive = true, size = 0, running = 0
  let remaining = 96 * 1024 * 1024
  const queue: (() => void)[] = []
  let observer: IntersectionObserver | undefined
  function load(path: string): Promise<string> {
    if (!alive) return Promise.resolve('')
    if (urls.has(path)) return urls.get(path)!
    if (urls.size >= 512) return Promise.resolve('')
    const value = new Promise<string>(resolve => {
      const run = async () => {
        running++
        try {
          if (!alive || size >= 64 * 1024 * 1024) return resolve('')
          const asset = await library.readAsset(id, path)
          size += asset.data.byteLength
          if (!alive || size > 64 * 1024 * 1024) return resolve('')
          if (path.toLowerCase().endsWith('.css')) return resolve(new TextDecoder().decode(asset.data))
          if (!asset.mime.startsWith('image/')) return resolve('')
          const blob = new Blob([asset.data.slice().buffer as ArrayBuffer], { type: asset.mime })
          if (!isolated) return resolve(URL.createObjectURL(blob))
          // 沙箱与阅读器不同源，不能解引用主窗口的 blob URL。仅向沙箱内嵌已验证的本地图片。
          const file = new FileReader()
          file.onloadend = () => resolve(typeof file.result === 'string' ? file.result : '')
          file.readAsDataURL(blob)
        } catch { resolve('') }
        finally { running--; queue.shift()?.() }
      }
      if (running < 3) void run()
      else queue.push(run)
    })
    urls.set(path, value)
    return value
  }
  async function read(path: string) {
    const value = await load(path)
    // 同一张图片被反复引用时，序列化 srcdoc 也要计入每份副本。
    if (isolated && value.length > remaining) return ''
    if (isolated) remaining -= value.length
    return value
  }
  async function fill(img: HTMLImageElement, paths: string[]) {
    const url = await read(paths[Number(img.dataset.bookImage)])
    if (alive && url) img.src = url
    else if (alive && !img.alt) img.alt = '找不到本地图片'
  }
  function observe(article: HTMLElement, paths: string[]) {
    if (!paths.length) return
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        observer?.unobserve(entry.target)
        void fill(entry.target as HTMLImageElement, paths)
      }
    }, { rootMargin: '800px' })
    for (const img of article.querySelectorAll('img[data-book-image]')) observer.observe(img)
  }
  function dispose() {
    alive = false
    observer?.disconnect()
    for (const [path, value] of urls) if (!isolated && !path.toLowerCase().endsWith('.css')) {
      void value.then(url => { if (url) URL.revokeObjectURL(url) })
    }
    urls.clear()
  }
  return { read, fill, observe, dispose }
}

// srcdoc 自带更严格的 CSP，原网页和主窗口不同源。CSS 只在沙箱内生效。
// 未识别的 CSS 地址（包括 @import）也受 CSP 限制。
const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"
export async function originalHtml(source: string, assets: ReturnType<typeof htmlAssets>) {
  const { input, doc, images } = htmlTree(source, true)
  async function rewrite(css: string, folder = '') {
    const matches = [...css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)]
    const values = await Promise.all(matches.map(match => {
      const path = imagePath(match[2].trim(), folder)
      return path ? assets.read(path) : ''
    }))
    let index = 0
    return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, value => {
      const url = values[index++]
      return url ? 'url("' + url + '")' : value
    })
  }
  const styles = [...input.querySelectorAll('style,link[rel~="stylesheet" i]')].slice(0, 128)
  const sheets = await Promise.all(styles.map(async el => {
    const href = el.localName === 'link' ? localAsset(el.getAttribute('href') || '') : undefined
    const css = el.localName === 'style' ? el.textContent || '' : href && /\.css$/i.test(href) ? await assets.read(href) : ''
    const style = doc.createElement('style')
    if (el.hasAttribute('media')) style.media = el.getAttribute('media')!
    style.textContent = (await rewrite(css, href?.split('/').slice(0, -1).join('/'))).replaceAll('<', '\\3c ')
    return style
  }))
  doc.head.replaceChildren(...sheets)
  await Promise.all([...doc.querySelectorAll<HTMLElement>('[style]')].map(async el => {
    const css = el.getAttribute('style')!
    if (/url\(/i.test(css)) el.setAttribute('style', await rewrite(css))
  }))
  await Promise.all([...doc.querySelectorAll<HTMLImageElement>('img[data-book-image]')].map(img => assets.fill(img, images)))
  const meta = doc.createElement('meta')
  meta.httpEquiv = 'Content-Security-Policy'
  meta.content = policy
  doc.head.prepend(meta)
  return '<!doctype html>' + doc.documentElement.outerHTML
}
