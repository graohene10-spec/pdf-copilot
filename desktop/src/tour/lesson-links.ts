import type { Director, Point } from './director'
import type { Play } from './lessons'

/*
 * 书内链接一小节：工具条上的按钮识别书内引用；正文里的编号引用带一道下划线，停上去弹出预览，
 * 卡片可以钉成能拖的小窗；点链接跳过去，原处留一枚「跳转前」书签，Alt + ← 回来；菜单里还有「用 AI 识别…」。
 * 画面在 TourLinks.vue（按钮、预览卡片、跳过去的那一页、确认框），正文里的下划线在 TourWorld.vue。
 */
type Stage = Director['api']
export type RefId = 'thm' | 'eq'
/** 一张预览卡片：哪一处引用、左上角在哪、钉住没有、里面往下滚了多少。 */
export type Peek = { ref: RefId; at: Point; pinned: boolean; scroll: number }
export type LinksScene = {
  /** 按钮：未识别 / 识别中（百分比）/ 已识别。菜单开着没有。 */
  phase: 'none' | 'indexing' | 'done'
  percent: number
  menu: boolean
  /** 鼠标停在哪一处引用上（那一处换成实色底）。 */
  hover: '' | RefId
  peeks: Peek[]
  /** 跳到了引用的那一页；原处留着「跳转前」书签。 */
  away: boolean
  back: boolean
  /** 「用 AI 识别书内引用？」确认框。 */
  confirm: boolean
}
export const freshLinks = (): LinksScene => ({ phase: 'none', percent: 0, menu: false, hover: '', peeks: [], away: false, back: false, confirm: false })

/* 正文里的两处引用和它们指向的地方。识别出来一共几处、AI 还要扫几页、预计多少 token，都是画出来的数。 */
export const REFS: Record<RefId, { label: string; page: number }> = {
  thm: { label: '定理 4.6', page: 64 },
  eq: { label: '式 (2.9)', page: 30 },
}
export const FOUND = 126
export const SCAN = { pages: 309, model: 'DeepSeek Flash', concurrency: 4, tokens: '52 万' }

async function click(stage: Stage, target: string, at?: [number, number]) {
  await stage.move(target, { at })
  await stage.click()
}
/* 预览卡片挂在引用下面，左沿对齐。 */
function below(stage: Stage, ref: RefId): Point {
  const box = stage.box(`.tw-ref-${ref}`)
  return { x: box.x - 8, y: box.y + box.height + 6 }
}

export const links: Play = async (stage, scene, say) => {
  scene.ai = false
  scene.links = freshLinks()
  const state = scene.links

  say('工具条上的书内链接按钮，点开选「识别」')
  stage.place({ x: 900, y: 790 })
  stage.look('.tw-refbtn', 1.5, [.5, 3.5])
  await click(stage, '.tw-refbtn')
  state.menu = true
  await stage.wait(700)
  await click(stage, '.tk-scan')
  state.menu = false; state.phase = 'indexing'
  await stage.wait(200)
  await stage.tween(1600, k => { state.percent = Math.round(k * 100) }, true)
  state.phase = 'done'
  await stage.wait(800)

  say('编号引用带一道下划线，鼠标停上去弹出预览')
  stage.look('.tw-ref-thm', 1.45, [1.2, 2.4])
  await stage.move('.tw-ref-thm', { at: [.5, .6], ms: 900 })
  state.hover = 'thm'
  await stage.wait(450)
  state.peeks.push({ ref: 'thm', at: below(stage, 'thm'), pinned: false, scroll: 0 })
  await stage.wait(1500)

  say('卡片里往下滚，能看到下一页')
  await stage.move('.tk-peek-thm .tk-peek-body', { at: [.5, .6], ms: 700 })
  state.hover = ''
  await stage.wait(200)
  const card = state.peeks[0]!, room = stage.box('.tk-peek-thm .tk-peek-page').height - stage.box('.tk-peek-thm .tk-peek-body').height + 40
  await stage.tween(1100, k => { card.scroll = room * k })
  await stage.wait(1100)

  // 钉住的小窗按住标题栏拖到页边；再钉一张。
  say('点图钉，卡片变成能拖动的小窗')
  await click(stage, '.tk-peek-thm .tk-pin')
  card.pinned = true
  await stage.wait(400)
  const page = stage.box('.tw-page')
  stage.look({ x: page.x + page.width - 40, y: page.y + 420 }, 1.2)
  await dock(stage, card, '.tk-peek-thm', { x: page.x + page.width - 90, y: page.y + 250 })
  await stage.move('.tw-ref-eq', { at: [.5, .6], ms: 800 })
  state.hover = 'eq'
  await stage.wait(400)
  state.peeks.push({ ref: 'eq', at: below(stage, 'eq'), pinned: false, scroll: 0 })
  // 改动要经过响应式数组里的那一份，画面才跟着变。
  const second = state.peeks[1]!
  await stage.wait(700)
  await click(stage, '.tk-peek-eq .tk-pin')
  second.pinned = true; state.hover = ''
  await stage.wait(300)
  // 第二张放在第一张下面；各风格字体不同、书页位置差几像素，底边留 10 像素别出画。
  const tall = stage.box('.tk-peek-eq').height
  await dock(stage, second, '.tk-peek-eq', { x: page.x + page.width - 90, y: Math.min(page.y + 480, 800 - tall - 10) })
  await stage.wait(500)

  // 跳过去：书页换成第 64 页，滚动条旁原处多一个空心的刻度。
  say('点链接跳过去，原处留一枚「跳转前」书签')
  stage.look('.tw-ref-thm', 1.3, [1.6, 1])
  await stage.move('.tw-ref-thm', { at: [.5, .6], ms: 800 })
  state.hover = 'thm'
  await stage.wait(300)
  await stage.click()
  state.hover = ''; state.away = true; state.back = true
  await stage.wait(500)
  stage.look('.tw-rail', 1.3, [-1.6, .3])
  await stage.wait(1800)

  say({ text: '按 Alt + ← 回到跳转前', keys: ['Alt', '←'] })
  await stage.wait(900)
  state.away = false; state.back = false
  await stage.wait(1500)

  say('菜单里还能「用 AI 识别…」，补上漏掉的')
  stage.look('.tw-refbtn', 1.5, [.5, 3.5])
  await click(stage, '.tw-refbtn')
  state.menu = true
  await stage.wait(700)
  await click(stage, '.tk-ai')
  state.menu = false; state.confirm = true
  await stage.wait(60)
  stage.look('.tk-confirm', 1.4)
  await stage.wait(2600)
}

/* 按住小窗的标题栏拖到 to（左上角）。 */
async function dock(stage: Stage, card: Peek, name: string, to: Point) {
  const head = stage.locate(`${name} .tk-peek-head`, [.3, .5]), from = { ...card.at }
  await stage.move(`${name} .tk-peek-head`, { at: [.3, .5], ms: 400 })
  stage.press()
  await stage.wait(200)
  await stage.move({ x: head.x + to.x - from.x, y: head.y + to.y - from.y }, { ms: 900, step: k => { card.at = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k } } })
  stage.release()
  await stage.wait(300)
}
