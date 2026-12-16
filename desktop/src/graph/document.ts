/** 图文档只有指向。只认独占整个文件的围栏，普通 Markdown 里的示例照常排版。 */
export type GraphPointer = { source: string; content: string }

export function graphMarkdown({ source, content }: GraphPointer) {
  return '```kaizhi-graph\n' + JSON.stringify({ v: 1, source, content }) + '\n```\n'
}

export function graphPointer(bytes: Uint8Array): GraphPointer | undefined {
  if (bytes.length > 1024) return
  const block = /^```kaizhi-graph\r?\n([^\r\n]+)\r?\n```\s*$/.exec(new TextDecoder().decode(bytes))
  if (!block) return
  try {
    const { v, source, content } = JSON.parse(block[1])
    if (v === 1 && typeof source === 'string' && /^[\w.-]+$/.test(source) &&
        typeof content === 'string' && /^[a-f0-9]{64}$/.test(content)) return { source, content }
  } catch { /* 不是有效指向，按普通 Markdown 打开。 */ }
}

export function graphUnavailable(textless: boolean, count: number) {
  if (textless) return '扫描版暂不支持'
  if (count < 15) return '没认出编号命题'
}
