import { test } from 'node:test'
import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import { installGithubFlavor } from '../src/components/markdown-github.ts'
import { installAssistantLinks } from '../src/ai/markdown-links.ts'

const render = source => { const markdown = new MarkdownIt({ html: false, linkify: true }); installGithubFlavor(markdown); return markdown.render(source) }

test('task lists render read-only checkboxes', () => {
  const html = render('- [x] done\n- [ ] todo\n- plain')
  assert.match(html, /<li class="task-list-item"><input class="task-list-checkbox" type="checkbox" tabindex="-1" aria-readonly="true" checked> done<\/li>/)
  assert.match(html, /<input class="task-list-checkbox" type="checkbox" tabindex="-1" aria-readonly="true"> todo/)
  assert.match(html, /<li>plain<\/li>/)
})

test('simple inline tags pass through without attributes', () => {
  assert.match(render('按 <kbd class="x" onclick="alert(1)">Ctrl</kbd> 与 H<sub>2</sub>O<br/>'), /按 <kbd>Ctrl<\/kbd> 与 H<sub>2<\/sub>O<br>/)
})

test('README style html becomes plain images and links; scripts and handlers are dropped', () => {
  const html = render('<p align="center"><img src="https://example.com/logo.png" alt="Logo" width="120" onerror="alert(1)"></p>\n\n<script>alert(1)</script>\n\n<a href="https://example.com" onclick="x()">site</a> <div style="color:red">text</div>')
  assert.match(html, /<p class="align-center"><img src="https:\/\/example.com\/logo.png" alt="Logo" width="120"><\/p>/)
  assert.match(html, /<a href="https:\/\/example.com">site<\/a>/)
  assert.doesNotMatch(html, /alert|onerror|onclick|<script|<div|style=/)
  assert.match(html, /text/)
})

test('answers render images with escaped alt text', () => {
  const markdown = new MarkdownIt({ html: false, linkify: true })
  installAssistantLinks(markdown)
  for (const url of ['https://example.invalid/a', 'http://example.invalid/b', '//example.invalid/c', 'local.png', 'blob:https://example.invalid/d']) {
    assert.equal(markdown.renderInline(`![**图** <img src=x> & 说明](${url})![](${url})`),
      `<img src="${url}" alt="图 &lt;img src=x&gt; &amp; 说明"><img src="${url}" alt="">`)
  }
  assert.equal(markdown.renderInline('![图](data:image/png;base64,YQ==)'), '<img src="data:image/png;base64,YQ==" alt="图">')
})

test('summary draft renders remote Markdown and HTML images like the reader', () => {
  const draft = new MarkdownIt()
  installGithubFlavor(draft)
  installAssistantLinks(draft)
  const source = '![甲](https://example.invalid/a) <img src="//example.invalid/b" alt="乙 & 丙">'
  assert.equal(draft.render(source).trim(), '<p><img src="https://example.invalid/a" alt="甲"> <img src="//example.invalid/b" alt="乙 &amp; 丙"></p>')
  assert.match(draft.render('<img src="data:image/png;base64,YQ==" alt="图" width="50">'), /<img src="data:image\/png;base64,YQ==" alt="图" width="50">/)
  assert.equal(draft.render(source), render(source))
})

test('summary draft: both Markdown and HTML links open outside the current window', () => {
  const draft = new MarkdownIt()
  installGithubFlavor(draft)
  installAssistantLinks(draft)
  const url = 'https://example.invalid/'
  for (const link of [`[链接](${url})`, `<a href="${url}" target="_self">链接</a>`]) {
    assert.equal(draft.render(link).trim(), `<p><a href="${url}" target="_blank" rel="noopener noreferrer">链接</a></p>`)
  }
})

test('answers: <details>/<summary> on their own lines become folds, other HTML stays text', async () => {
  const { installFold } = await import('../src/components/markdown-fold.ts')
  const markdown = new MarkdownIt({ html: false, breaks: true }); installFold(markdown)
  const html = markdown.render('前言\n<details>\n<summary><strong>1　置换</strong>　｜　先算谁？</summary>\n\n- 一条\n- 两条\n\n<details>\n<summary>例题</summary>\n\n正文 <b>x</b>\n</details>\n</details>\n\n<details open><summary>写在一行</summary>\n里面\n</details>\n\n<script>alert(1)</script>')
  assert.equal(html.match(/<details/g).length, 3)
  assert.equal(html.match(/<\/details>/g).length, 3)
  assert.match(html, /<details class="answer-fold">\s*<summary><strong>1　置换<\/strong>　｜　先算谁？<\/summary>/)
  assert.match(html, /<details class="answer-fold" open="">\s*<summary>写在一行<\/summary>/)
  assert.match(html, /<p>正文 &lt;b&gt;x&lt;\/b&gt;<\/p>\s*<\/details>/)
  assert.doesNotMatch(html, /&lt;\/?(details|summary)/)
  assert.match(html, /&lt;script&gt;/)
})
