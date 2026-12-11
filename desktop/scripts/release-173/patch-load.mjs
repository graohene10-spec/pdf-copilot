// patch-hook.mjs 注册的加载钩子：命中的模块读出原文，逐条替换；有一条找不到原文就抛错。
// 某一条带了 skipIf、而原文里已经有这段字（例如脚本自己已经写了 configLoader: 'native'），这一条就跳过。
let patches = []
export async function initialize(data) { patches = data?.patches || [] }
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context)
  const mine = patches.filter(patch => url.endsWith(patch.file))
  if (!mine.length || result.source == null) return result
  let source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8')
  for (const patch of mine) {
    if (patch.skipIf && source.includes(patch.skipIf)) continue
    if (!source.includes(patch.from)) throw new Error(`[release-173 patch] ${patch.file} 里找不到要换的原文：${patch.from}`)
    source = source.replace(patch.from, patch.to)
  }
  return { ...result, source, shortCircuit: true }
}
