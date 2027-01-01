import test from 'node:test'
import assert from 'node:assert/strict'
import { documentKind } from '../src/library/document-display.ts'
import { localAsset, imagePath, decodeHtml } from '../src/document/html.ts'
import { normalizePreferences } from '../src/settings/model.ts'
import { createDocumentSession } from '../src/document/session.mjs'

test('HTML 的默认视图和询问开关独立保存，旧设置和异常值回到阅读模式', () => {
  assert.deepEqual(normalizePreferences({html:{mode:'original',ask:false}}).html, {mode:'original',ask:false})
  for (const input of [{}, {html:{mode:'other',ask:0}}, {html:null}]) {
    assert.deepEqual(normalizePreferences(input).html, {mode:'reader',ask:true})
  }
  assert.equal(documentKind('笔记.HTML'), 'html')
  assert.equal(documentKind('笔记.hTm'), 'html')
  assert.equal(documentKind('笔记.htm.txt'), undefined)
})
test('HTML 资源限制在文档内，CSS 可从子目录相对引用图片', () => {
  assert.equal(imagePath('../图/a%20b.png?v=1#x','css'), '图/a b.png')
  for (const name of ['../../a.png','%2e%2e/%2e%2e/a.png','https://example.org/a.png','//example.org/a.png','C:\\a.png','%5c%5cHost/test.png','file:///a.png','data:text/html,foo','/x.png']) {
    assert.equal(localAsset(name, 'css'), undefined, name)
  }
  assert.equal(imagePath('readme.txt'), undefined)
  assert.match(decodeHtml(Uint8Array.from([...new TextEncoder().encode('<meta charset="gb2312">'),0xd6,0xd0,0xce,0xc4])), /中文/)
})
test('HTML 工具会话按阅读模式正文定位，跨片段搜索和目录都保留正确的行号', async () => {
  const text = ['# 正文', '# 代码中的井号', ...Array(80).fill('段落'), '## 终章', '检索内容'].join('\n')
  const headings = [{title:'正文',level:1,line:1}, {title:'终章',level:2,line:83}]
  const session = await createDocumentSession({text,headings,line:83}, {kind:'html',title:'讲义.htm'}, {}, false)
  try {
    assert.equal(session.seed.kind, 'html')
    assert.match(session.document.instructions, /HTML/)
    assert.equal(session.seed.info.currentPage, 2)
    assert.deepEqual(session.seed.info.outline.map(h=>h.line), [1,83])
    const result = await session.document.tool('pdf_search', {query:'检索内容'})
    assert.equal(result.evidence[0].line, 84)
    assert.ok(result.evidence[0].sourceId)
  } finally { session.close() }
})
