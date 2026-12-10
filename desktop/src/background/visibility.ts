// 文档库背景什么时候挂上（纯函数，单元测试直接加载）。
//   · 铅笔草稿、暖色极简：流形与神经网络（ManifoldDoodle）；
//   · 构成主义：几个循环动画轮换，「机器造机器」是其中一个（ConstructivistBackground）。两者互斥：构成主义下不挂旧背景。
// 同一组开关：「背景动画」（manifold.show，第 8 节第 2 题 a：关掉就不挂机器）、「阅读时也显示」（manifold.reader）。
// 打开着文档时不挂，除非「阅读时也显示」开着。管理对话整页盖住时不在这里判断：挂着、暂停（covered 属性）。
export type BackdropScene = 'manifold' | 'machine' | null
export function backdropScene(appearance: { style: string; manifold: { show: boolean; reader: boolean } }, reading: boolean): BackdropScene {
  const { style, manifold } = appearance
  if (!manifold.show || (reading && !manifold.reader)) return null
  if (style === 'sketch' || style === 'warm') return 'manifold'
  if (style === 'constructivist') return 'machine'
  return null
}
