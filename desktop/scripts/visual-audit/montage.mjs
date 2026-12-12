// 总览图：每个界面的几张截图（几套风格 × 深浅 × 窗口）缩小拼成一张，先看总览、有疑点再看原图或裁近看。
//   node scripts/visual-audit/montage.mjs <outDir> <section> [columns=4] [tile=620]
// 结果在 <outDir>/_总览/<section>-<界面>.jpg。也能裁近看：node scripts/visual-audit/montage.mjs crop <png> <x> <y> <w> <h> <out.png> [scale=2]
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch } from '../constructivist/lib.mjs'

const args = process.argv.slice(2)
const browser = await launch()
const page = await browser.newPage()
await page.route(/^(https?|wss?):\/\//, route => route.abort())
try {
  if (args[0] === 'crop') {
    const [, file, x, y, w, h, out, scale = '2'] = args
    const b64 = readFileSync(resolve(file)).toString('base64')
    const data = await page.evaluate(async ({ b64, x, y, w, h, scale }) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode()
      const c = document.createElement('canvas'); c.width = w * scale; c.height = h * scale
      const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(img, x, y, w, h, 0, 0, w * scale, h * scale)
      return c.toDataURL('image/png').split(',')[1]
    }, { b64, x: +x, y: +y, w: +w, h: +h, scale: +scale })
    writeFileSync(resolve(out), Buffer.from(data, 'base64'))
  } else if (args[0] === 'combo') {
    // 一张总览里放同一种风格 / 深浅 / 窗口下的所有界面：node scripts/visual-audit/montage.mjs combo <outDir> <section> <combo 文件名，如 constructivist-浅色-2576x1378> [columns] [tile]
    const [, outArg, section, combo, columns = '4', tile = '620'] = args
    const OUT = resolve(outArg), base = join(OUT, section), dest = join(OUT, '_总览'); mkdirSync(dest, { recursive: true })
    const states = readdirSync(base).filter(name => statSync(join(base, name)).isDirectory()).sort()
    const images = states.flatMap(state => { try { return [{ name: state, b64: readFileSync(join(base, state, `${combo}.png`)).toString('base64') }] } catch { return [] } })
    const chunk = 12
    for (let at = 0; at < images.length; at += chunk) {
      const data = await page.evaluate(async ({ images, columns, tile, title }) => {
        // 一张张解码（一起解大图会解不出来）；解不出来的跳过
        const loaded = []; for (const item of images) { try { const img = new Image(); img.src = 'data:image/png;base64,' + item.b64; await img.decode(); loaded.push({ ...item, img }) } catch { /* 跳过 */ } }
        const rows = Math.ceil(loaded.length / columns), cellH = Math.max(...loaded.map(({ img }) => img.height * tile / img.width)) + 22
        const c = document.createElement('canvas'); c.width = columns * (tile + 8) + 8; c.height = rows * (cellH + 8) + 36
        const g = c.getContext('2d'); g.fillStyle = '#777'; g.fillRect(0, 0, c.width, c.height)
        g.fillStyle = '#fff'; g.font = 'bold 18px sans-serif'; g.fillText(title, 10, 24)
        loaded.forEach(({ name, img }, index) => { const x = 8 + (index % columns) * (tile + 8), y = 36 + Math.floor(index / columns) * (cellH + 8); g.fillStyle = '#fff'; g.font = '13px sans-serif'; g.fillText(name, x, y + 14); g.drawImage(img, x, y + 20, tile, img.height * tile / img.width) })
        return c.toDataURL('image/jpeg', .85).split(',')[1]
      }, { images: images.slice(at, at + chunk), columns: +columns, tile: +tile, title: `${section} / ${combo} (${at / chunk + 1})` })
      writeFileSync(join(dest, `${section}-${combo}-${at / chunk + 1}.jpg`), Buffer.from(data, 'base64'))
    }
  } else {
    const [outArg, section, columns = '4', tile = '620'] = args
    const OUT = resolve(outArg), base = join(OUT, section), dest = join(OUT, '_总览'); mkdirSync(dest, { recursive: true })
    for (const state of readdirSync(base).filter(name => statSync(join(base, name)).isDirectory())) {
      const files = readdirSync(join(base, state)).filter(name => name.endsWith('.png')).sort()
      if (!files.length) continue
      const images = files.map(name => ({ name: name.replace('.png', ''), b64: readFileSync(join(base, state, name)).toString('base64') }))
      const data = await page.evaluate(async ({ images, columns, tile, title }) => {
        // 一张张解码（一起解大图会解不出来）；解不出来的跳过
        const loaded = []; for (const item of images) { try { const img = new Image(); img.src = 'data:image/png;base64,' + item.b64; await img.decode(); loaded.push({ ...item, img }) } catch { /* 跳过 */ } }
        const rows = Math.ceil(loaded.length / columns), cellH = Math.max(...loaded.map(({ img }) => img.height * tile / img.width)) + 22
        const c = document.createElement('canvas'); c.width = columns * (tile + 8) + 8; c.height = rows * (cellH + 8) + 36
        const g = c.getContext('2d'); g.fillStyle = '#777'; g.fillRect(0, 0, c.width, c.height)
        g.fillStyle = '#fff'; g.font = 'bold 18px sans-serif'; g.fillText(title, 10, 24)
        loaded.forEach(({ name, img }, index) => {
          const x = 8 + (index % columns) * (tile + 8), y = 36 + Math.floor(index / columns) * (cellH + 8), h = img.height * tile / img.width
          g.fillStyle = '#fff'; g.font = '13px sans-serif'; g.fillText(name, x, y + 14)
          g.drawImage(img, x, y + 20, tile, h)
        })
        return c.toDataURL('image/jpeg', .82).split(',')[1]
      }, { images, columns: +columns, tile: +tile, title: `${section} / ${state}` })
      writeFileSync(join(dest, `${section}-${state}.jpg`), Buffer.from(data, 'base64'))
    }
  }
} finally { await browser.close() }
