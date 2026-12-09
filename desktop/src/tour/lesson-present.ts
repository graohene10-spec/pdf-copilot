import type { Play } from './lessons'

/*
 * 放映一小节：点工具条上的放映（F5），顶栏、侧栏、助手栏收走，全屏一屏一页；方向键、空格、滚轮翻页；
 * 鼠标推到顶边，工具条从上面滑下来（多一颗「阅读助手」），Esc 退出、一切还原。画面在 TourPresent.vue。
 */
export type PresentScene = {
  /** 放映中；正在看第几页（从 0 数，0 是第 87 页）；工具条滑下来了没有。 */
  on: boolean
  page: number
  bar: boolean
}
export const freshPresent = (): PresentScene => ({ on: false, page: 0, bar: false })

export const present: Play = async (stage, scene, say) => {
  scene.present = freshPresent()
  const state = scene.present

  say({ text: '点工具条上的放映，或按 F5', keys: ['F5'] })
  stage.place({ x: 760, y: 790 })
  stage.look('.tw-present', 1.6, [.5, 4])
  await stage.move('.tw-present', { ms: 900 })
  await stage.wait(300)
  await stage.click()
  state.on = true
  stage.look(null, 1)
  await stage.move({ x: 1040, y: 560 }, { ms: 800 })
  await stage.wait(1300)

  say({ text: '方向键、空格、滚轮翻页', keys: ['→'] })
  await stage.wait(700)
  state.page = 1
  await stage.wait(1400)
  state.page = 2
  await stage.wait(1500)

  // 工具条和平时同一条，放映时多一颗「阅读助手」。
  say({ text: '鼠标推到顶边滑出工具条，Esc 退出', keys: ['Esc'] })
  await stage.move({ x: 700, y: 8 }, { ms: 900 })
  state.bar = true
  // 镜头放大到工具条中段（目录到「阅读助手」那一截），不被上面的小节标签和拍数点挡住。
  stage.look('.tp-bar', 2, [.34, 1.4])
  await stage.wait(2000)
  stage.look(null, 1)
  await stage.move({ x: 820, y: 420 }, { ms: 700 })
  state.bar = false
  await stage.wait(500)
  state.on = false
  await stage.wait(1500)
}
