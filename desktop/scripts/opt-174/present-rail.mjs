// 第 10 条：放映的缩略图栏（PresentRail）。
// A. 深色下小图里的彩色照片不该被反相：和阅读区里同一页一样，字和线反相、照片保持原色。合成一本 6 页的书：
//    第 1、3、5 页各有一张彩色「照片」（RGB 图），第 2 页有一张白底黑字的灰度「扫描」图（阅读区里它跟着文字反相）。
//    量栏里小图上照片中心那一点的颜色，和阅读区同一页同一处比；拍栏和阅读区。
// B. 栏的宽度变了（窗口变窄 / 变宽，栏跟着变宽窄），已经画好的小图要按新宽度重画，不糊、不留白。
//    量每张小图画的像素宽和它现在的框宽（乘设备像素比）差多少。
//   node scripts/opt-174/present-rail.mjs <outDir> [port=1652] [styles=…] [sections=photo,width]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, openDoc, sleep, settled, output, retry } from './lib.mjs'

const { out, check, note, save, failed } = output('artifacts/opt-174/present-rail')
const port = Number(process.argv[3] || 1652)
const styles = (process.argv[4] || STYLES.join(',')).split(',')
const sections = (process.argv[5] || 'photo,width').split(',')
const NAME = '照片与扫描.pdf'

/** 6 页：彩色照片（RGB，天空渐变 + 山 + 太阳）在 1、3、5 页，白底黑字的灰度扫描在第 2 页。 */
function photoBook() {
  const objects = [], add = value => { objects.push(value); return objects.length }
  add(''); add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const W = 160, H = 110, rgb = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const mountain = y > H * .55 + Math.sin(x / 13) * 12, sun = (x - 118) ** 2 + (y - 28) ** 2 < 260
    rgb.push(...(sun ? [250, 200, 40] : mountain ? [40, 120 + (x % 40), 60] : [60 + y, 120 + y, 230]))
  }
  const photo = add(`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${rgb.length * 2 + 1} >>\nstream\n${Buffer.from(rgb).toString('hex')}>\nendstream`)
  const gray = []
  for (let y = 0; y < 140; y++) for (let x = 0; x < 200; x++) gray.push(y % 14 < 5 && x > 16 && x < 184 && (x * 7 + y) % 23 > 4 ? 40 : 238)
  const scan = add(`<< /Type /XObject /Subtype /Image /Width 200 /Height 140 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${gray.length * 2 + 1} >>\nstream\n${Buffer.from(gray).toString('hex')}>\nendstream`)
  const pages = []
  for (let n = 1; n <= 6; n++) {
    const lines = Array.from({ length: 10 }, (_, i) => `BT /F1 12 Tf 60 ${330 - i * 18} Td (Line ${i + 1} of body text on page ${n}.) Tj ET`).join('\n')
    const image = n % 2 ? `q 320 0 0 220 140 420 cm /Im1 Do Q` : n === 2 ? `q 320 0 0 224 140 420 cm /Im2 Do Q` : ''
    const ops = `BT /F1 28 Tf 60 740 Td (Page ${n}) Tj ET\n${image}\n${lines}`
    const content = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`)
    pages.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im1 ${photo} 0 R /Im2 ${scan} 0 R >> >> /Contents ${content} 0 R >>`))
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[1] = `<< /Type /Pages /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  let body = '%PDF-1.7\n'; const offsets = []
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(body)); body += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body)
}
// 照片在页面上的位置（PDF 坐标 140..460 × 420..640）的中心，用页面的比例表示：x 300/595，y (842-530)/842
const PHOTO = { x: 300 / 595, y: (842 - 530) / 842 }, SUN = { x: (140 + 320 * 118 / 160) / 595, y: (842 - 640 + 220 * 28 / 110) / 842 }

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
/** 屏幕上某一点的颜色（截一像素）。 */
async function pixel(page, x, y) {
  const png = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })
  return page.evaluate(async b64 => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = new OffscreenCanvas(1, 1), g = c.getContext('2d'); g.drawImage(img, 0, 0); return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)] }, png.toString('base64'))
}
const close = (a, b, tolerance = 40) => a.every((value, index) => Math.abs(value - b[index]) <= tolerance)
async function waitDrawn(page) {
  let last = ''
  for (let i = 0; i < 40; i++) {
    const now = await page.evaluate(() => { const rail = document.querySelector('.present-rail'); return rail ? `${rail.dataset.drawing || ''}|${rail.querySelectorAll('.rail-frame > img').length}` : '' })
    if (now === last && now.startsWith('|')) break
    last = now; await sleep(400)
  }
  await sleep(600)
}
async function present(page, size) {
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('F5'); await page.locator('.pdf-reader.presenting').first().waitFor(); await sleep(2200); await settled(page)
  await page.mouse.move(size.width * .6, size.height / 2); await sleep(700)
}
async function unpresent(page) { if (await page.locator('.pdf-reader.presenting').count()) { await page.keyboard.press('F5'); await sleep(1600); await settled(page) } }
/** 栏里第 n 页小图的框（屏幕坐标）。 */
const frameBox = (page, n) => page.locator(`.present-rail [data-page="${n}"] .rail-frame`).boundingBox()
/** 每张画好的小图：画的像素宽、现在的框宽 × 设备像素比。 */
const sharpness = page => page.evaluate(() => [...document.querySelectorAll('.present-rail .rail-frame > img')].map(img => ({ page: Number(img.closest('[data-page]').dataset.page), natural: img.naturalWidth, needed: Math.round(img.parentElement.clientWidth * devicePixelRatio) })).filter(item => item.natural))

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seed(page, { style: styles[0], theme, extra: [{ name: NAME, type: 'application/pdf', data: photoBook() }] })
        for (const style of styles) {
          await unpresent(page); await toLibrary(page); await setAppearance(page, { style, theme })
          await openDoc(page, NAME, { outline: true, assistant: false })
          if (!(await page.locator('.document-outline:visible').count())) { await page.locator('.reader-tools button:visible', { hasText: '目录' }).first().click(); await sleep(900) }
          await present(page, size); await waitDrawn(page)
          if (sections.includes('photo')) {
            // 阅读区：第 1 页（照片页）就是当前页
            const slot = await page.locator('.pdf-reader.presenting .page-slot[data-page="1"]').boundingBox()
            const readerSky = await pixel(page, slot.x + slot.width * PHOTO.x, slot.y + slot.height * PHOTO.y), readerSun = await pixel(page, slot.x + slot.width * SUN.x, slot.y + slot.height * SUN.y)
            const thumb = await frameBox(page, 1)
            const railSky = await pixel(page, thumb.x + thumb.width * PHOTO.x, thumb.y + thumb.height * PHOTO.y), railSun = await pixel(page, thumb.x + thumb.width * SUN.x, thumb.y + thumb.height * SUN.y)
            const scanThumb = await frameBox(page, 2)
            await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-放映和缩略图栏.png`) })
            await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-栏近看.png`), clip: { x: Math.max(0, thumb.x - 50), y: Math.max(0, thumb.y - 10), width: thumb.width + 70, height: Math.min(size.height - Math.max(0, thumb.y - 10), (scanThumb.y + scanThumb.height) - thumb.y + 20) } })
            check(`${style} ${tone(theme)} ${size.width}×${size.height}：栏里照片的颜色和阅读区同一处一样（天空、太阳）`, close(railSky, readerSky) && close(railSun, readerSun), { 阅读区: { 天空: readerSky, 太阳: readerSun }, 栏: { 天空: railSky, 太阳: railSun } })
          }
          if (sections.includes('width') && style === styles[0]) {
            // 窗口变窄：栏跟着变窄（并排时的容器查询 / 窄窗口的媒体查询）；画好的小图按新宽度重画；再变回来也一样
            const wide = await sharpness(page)
            for (const width of [820, size.width]) {
              await page.setViewportSize({ width, height: size.height }); await sleep(1500); await waitDrawn(page); await sleep(800)
              const now = await sharpness(page), railWidth = await page.locator('.present-rail').evaluate(e => Math.round(e.getBoundingClientRect().width))
              const off = now.filter(item => Math.abs(item.natural - item.needed) > 2)
              await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-窗口${width}宽-栏.png`), clip: await page.locator('.present-rail').boundingBox() })
              check(`${style} ${tone(theme)} ${size.width}×${size.height}：窗口改成 ${width} 宽（栏 ${railWidth}px），画好的小图都按现在的宽度画`, now.length > 0 && off.length === 0, { 原来: wide.slice(0, 3), 现在: now.slice(0, 4), 对不上的: off.slice(0, 4) })
            }
          }
          await unpresent(page)
          await page.locator('button.close-tab').first().click().catch(() => {}); await sleep(600)
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }
